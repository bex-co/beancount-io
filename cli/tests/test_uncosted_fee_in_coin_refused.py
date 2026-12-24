"""A purchase whose fee is taken out of the coin bought is refused with the coin's cost and the fee's value (w1/709).

`0.099 BTC` and `Expenses:Fees 0.001 BTC` beside `-6000.00 USD @@ 0.1 BTC` is how
exchanges commonly fill an order. It was written with exit 0 and no warning, and
left 0.099 BTC with no cost beside `0.5 BTC {30000.00 USD}`, so a `{}` sale of the
whole balance was refused "Not enough lots". The same purchase with no fee was
refused already (w1/706, `test_uncosted_receipt_refused.py`). A rebate in the coin,
and coin another account gives up beside the purchase, hid it in the same way.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import managed_load
from cli.main import app
from tests.test_uncosted_payment_refused import (
    COINS,
    EUROS,
    IMPORTER,
    PLAIN_EUROS,
    SHORT,
    STAKED,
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
from tests.test_uncosted_receipt_refused import (
    CASH,
    COIN_TAIL,
    COVERED,
    ETH,
    ETH_AT_COST,
    GOT,
    OTHER_COINS,
    OTHER_PLAIN,
    PAID,
    SAME_VALUE,
    SAP_IN_EUROS,
    SELLS,
    SOLD,
    TAIL,
    _sell_all,
)
from tests.test_uncosted_sale_refused import ZERO_NET, _bea

LATER_OTHER_COINS = _entry("2025-01-16", "Assets:Other  0.2 BTC {33000.00 USD}", "Assets:Cash  -6600.00 USD")

NET = "Assets:Exchange 0.099 BTC"
FEE = "Expenses:Fees 0.001 BTC"
COSTED = "Assets:Exchange 0.099 BTC {60000.00 USD}"
FEE_PAID = "Expenses:Fees 60.00 USD"
SWAPPED = "Assets:Stock -2 ETH @ 0.05 BTC"
HINT = (
    f"For a purchase, record the cost per unit: '{COSTED}'. Write the other postings in BTC, and what is quoted in it, "
    f"in USD instead: '{FEE_PAID}' and '{PAID}'."
)
REFUSAL = f"'{NET}' {COIN_TAIL} {HINT}"
GIVEN = "Assets:Other -0.1 BTC"
MOVES = (
    "moves BTC that Assets:Other holds at cost to {into} with neither a cost nor a price, which Beancount books as a "
    "new BTC short beside the lot: the lot stays whole, and the units arrive with no cost basis and no purchase date."
)


def _advised(message: str) -> list[str]:
    """Every posting the refusal says to write."""
    return re.findall(r"'([^']*)'", re.split(r"no gain is booked on them\. |no purchase date\. ", message)[1])


def _worth(leg: str) -> Decimal:
    """What a posting of the form is worth in its currency, as Beancount weighs it."""
    _, units, _, *rate = leg.split()
    number = Decimal(units)
    if not rate:
        return number
    if rate[0] == "@@":
        return Decimal(rate[1]).copy_sign(number)
    if rate[0].startswith("{{"):
        return Decimal(rate[0].strip("{"))
    return number * Decimal(rate[1] if rate[0] == "@" else rate[0].strip("{"))


def _balances(ledger: Path) -> dict[str, str]:
    """What each account outside the assets holds, opening entries' accounts apart, and the cash."""
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory

    held: dict[str, Inventory] = {}
    for entry in managed_load.load_file(ledger)[0]:
        for posting in entry.postings if isinstance(entry, Transaction) and entry.narration == "Swap" else ():
            if not posting.account.startswith(("Assets:Exchange", "Assets:Other", "Assets:Stock", "Assets:Euros")):
                held.setdefault(posting.account, Inventory()).add_position(posting)
    return {account: units.to_string(parens=False) for account, units in held.items()}


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize("booking", ["", ' "FIFO"', ' "AVERAGE"'], ids=["strict", "fifo", "average"])
def test_a_fee_taken_out_of_the_coin_bought_is_refused_with_its_value(
    tmp_path: Path, booking: str, json_output: bool
) -> None:
    content = _books(COINS, booking=booking)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, NET, FEE, CASH, json_output=json_output)

    assert result.returncode == 2, result.stdout + result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        message = error["message"]
    else:
        message = " ".join(result.stderr.split()).removeprefix("Error: ")
    assert message == f"--posting 1 {REFUSAL} Nothing was written."
    assert ledger.read_text() == content


@pytest.mark.parametrize(
    ("content", "postings", "values", "advised", "says", "kept", "balances", "left", "gain"),
    [
        (
            _books(COINS),
            [NET, FEE, CASH],
            [],
            [COSTED, FEE_PAID, PAID],
            f"{NET} {COIN_TAIL} {HINT}",
            [],
            {"Expenses:Fees": "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        (
            _books(COINS),
            [GOT, "Assets:Exchange -0.001 BTC", FEE, CASH],
            [],
            [COSTED, FEE_PAID, PAID],
            f"{GOT} {COIN_TAIL} {HINT}",
            [],
            {"Expenses:Fees": "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        (
            _books(COINS),
            ["Assets:Exchange", FEE, CASH],
            [],
            [COSTED, FEE_PAID, PAID],
            f"was given no amount, so Beancount filled in 0.099 BTC. That {COIN_TAIL}",
            [],
            {"Expenses:Fees": "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        # A fee left with no amount, where its account takes the coin.
        (
            _books(COINS).replace("open Expenses:Fees", "open Expenses:Fees USD, BTC"),
            [NET, "Expenses:Fees", CASH],
            [],
            [COSTED, FEE_PAID, PAID],
            f"{NET} {COIN_TAIL} {HINT}",
            [],
            {"Expenses:Fees": "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.1005 BTC", "Income:Staking -0.0005 BTC", CASH],
            [],
            ["Assets:Exchange 0.1005 BTC {60000.00 USD}", "Income:Staking -30.00 USD", PAID],
            COIN_TAIL,
            [],
            {"Income:Staking": "-30.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.6005 BTC",
            "21005",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.0995 BTC", FEE, "Income:Staking -0.0005 BTC", CASH],
            [],
            ["Assets:Exchange 0.0995 BTC {60000.00 USD}", FEE_PAID, "Income:Staking -30.00 USD", PAID],
            COIN_TAIL,
            [],
            {"Expenses:Fees": "60.00 USD", "Income:Staking": "-30.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.5995 BTC",
            "20995",
        ),
        # Where the price repeats, or puts the fee between cents, the parts are totals.
        (
            _books(COINS),
            ["Assets:Exchange 0.0299 BTC", "Expenses:Fees 0.0001 BTC", "Assets:Cash -1000 USD @@ 0.03 BTC"],
            [],
            ["Assets:Exchange 0.0299 BTC {{996.67 USD}}", "Expenses:Fees 3.33 USD", "Assets:Cash -1000.00 USD"],
            "record the total cost",
            [],
            {"Expenses:Fees": "3.33 USD", "Assets:Cash": "-1000.00 USD"},
            "0.5299 BTC",
            "21096.33",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.1023 BTC", "Expenses:Fees 0.0001 BTC", "Assets:Cash -6271.93 USD @@ 0.1024 BTC"],
            [],
            ["Assets:Exchange 0.1023 BTC {{6265.81 USD}}", "Expenses:Fees 6.12 USD", "Assets:Cash -6271.93 USD"],
            "record the total cost",
            [],
            {"Expenses:Fees": "6.12 USD", "Assets:Cash": "-6271.93 USD"},
            "0.6023 BTC",
            "20895.19",
        ),
        # A fee worth less than a cent is still a fee.
        (
            _books(COINS),
            ["Assets:Exchange 0.0999999 BTC", "Expenses:Fees 0.0000001 BTC", CASH],
            [],
            ["Assets:Exchange 0.0999999 BTC {60000.00 USD}", "Expenses:Fees 0.006 USD", PAID],
            COIN_TAIL,
            [],
            {"Expenses:Fees": "0.006 USD", "Assets:Cash": "-6000.00 USD"},
            "0.5999999 BTC",
            "20999.999",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.0299999 BTC", "Expenses:Fees 0.0000001 BTC", "Assets:Cash -1000.00 USD @@ 0.03 BTC"],
            [],
            [
                "Assets:Exchange 0.0299999 BTC {{999.9967 USD}}",
                "Expenses:Fees 0.0033 USD",
                "Assets:Cash -1000.00 USD",
            ],
            "record the total cost",
            [],
            {"Expenses:Fees": "0.0033 USD", "Assets:Cash": "-1000.00 USD"},
            "0.5299999 BTC",
            "21099.9963",
        ),
        (
            _books(COINS),
            [NET, FEE, CASH, "Expenses:Fees 5.00 USD", "Assets:Cash"],
            [],
            [COSTED, FEE_PAID, PAID],
            f"{HINT} Keep the other postings, Assets:Cash with no amount among them.",
            ["Expenses:Fees 5.00 USD", "Assets:Cash"],
            {"Expenses:Fees": "65.00 USD", "Assets:Cash": "-6005.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.059 BTC", "Assets:Other 0.04 BTC", FEE, CASH],
            [],
            [
                "Assets:Exchange 0.059 BTC {60000.00 USD}",
                "Assets:Other 0.04 BTC {60000.00 USD}",
                FEE_PAID,
                PAID,
            ],
            COIN_TAIL,
            [],
            {"Expenses:Fees": "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.559 BTC",
            "20590",
        ),
        (
            _books(COINS, OTHER_PLAIN),
            [
                "Assets:Exchange 0.01 BTC",
                "Assets:Other 0.0199 BTC",
                "Expenses:Fees 0.0001 BTC",
                "Assets:Cash -1000 USD @@ 0.03 BTC",
            ],
            [],
            [
                "Assets:Exchange 0.01 BTC {{333.33 USD}}",
                "Assets:Other 0.0199 BTC @@ 663.34 USD",
                "Expenses:Fees 3.33 USD",
                "Assets:Cash -1000.00 USD",
            ],
            COIN_TAIL,
            [],
            {"Expenses:Fees": "3.33 USD", "Assets:Cash": "-1000.00 USD"},
            "0.51 BTC",
            "20366.67",
        ),
        # Paid with something else: placeholders in the lot's currency.
        (
            _books(COINS, ETH),
            [NET, FEE, SWAPPED],
            ["60000", "60", "3000"],
            ["Assets:Exchange 0.099 BTC {COST USD}", "Expenses:Fees VALUE USD", "Assets:Stock -2 ETH @ PRICE USD"],
            TAIL.format(got="BTC", account="Assets:Exchange", given="ETH"),
            [],
            {"Expenses:Fees": "60 USD"},
            "0.599 BTC",
            "20990",
        ),
        (
            _books(COINS, ETH),
            ["Assets:Exchange 0.1005 BTC", "Income:Staking -0.0005 BTC", SWAPPED],
            ["60000", "30", "3000"],
            [
                "Assets:Exchange 0.1005 BTC {COST USD}",
                "Income:Staking -VALUE USD",
                "Assets:Stock -2 ETH @ PRICE USD",
            ],
            TAIL.format(got="BTC", account="Assets:Exchange", given="ETH"),
            [],
            {"Income:Staking": "-30 USD"},
            "0.6005 BTC",
            "21005",
        ),
        (
            _books(EUROS),
            ["Assets:Euros 990.00 EUR", "Expenses:Fees 10.00 EUR", "Assets:Cash -1100.00 USD @@ 1000.00 EUR"],
            [],
            ["Assets:Euros 990.00 EUR {1.10 USD}", "Expenses:Fees 11.00 USD", "Assets:Cash -1100.00 USD"],
            TAIL.format(got="EUR", account="Assets:Euros", given="USD"),
            [],
            {"Expenses:Fees": "11.00 USD", "Assets:Cash": "-1100.00 USD"},
            "2990.00 EUR",
            "399",
        ),
        # Coin held with no cost that another account gives up is priced, as is coin that repays a loan.
        (
            _books(COINS, OTHER_PLAIN),
            ["Assets:Exchange 0.2 BTC", GIVEN, CASH],
            [],
            ["Assets:Exchange 0.2 BTC {60000.00 USD}", f"{GIVEN} @ 60000.00 USD", PAID],
            COIN_TAIL,
            [],
            {"Assets:Cash": "-6000.00 USD"},
            "0.7 BTC",
            "22000",
        ),
        (
            _books(COINS, OTHER_PLAIN),
            ["Assets:Exchange 0.129 BTC", GIVEN, FEE, "Assets:Cash -1000.00 USD @@ 0.03 BTC"],
            [],
            [
                "Assets:Exchange 0.129 BTC {{4300.00 USD}}",
                "Expenses:Fees 33.33 USD",
                f"{GIVEN} @@ 3333.33 USD",
                "Assets:Cash -1000.00 USD",
            ],
            COIN_TAIL,
            [],
            {"Expenses:Fees": "33.33 USD", "Assets:Cash": "-1000.00 USD"},
            "0.629 BTC",
            "24730",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.06 BTC", "Equity:Opening 0.04 BTC", CASH],
            [],
            ["Assets:Exchange 0.06 BTC {60000.00 USD}", "Equity:Opening 0.04 BTC @ 60000.00 USD", PAID],
            COIN_TAIL,
            [],
            {"Equity:Opening": "0.04 BTC", "Assets:Cash": "-6000.00 USD"},
            "0.56 BTC",
            "20600",
        ),
        # The fee typed beside the units it was taken out of, which Beancount's tolerance lets by.
        (
            _books(COINS),
            [GOT, FEE, CASH],
            [],
            ["Assets:Exchange 0.1 BTC {{5940.59 USD}}", "Expenses:Fees 59.41 USD", PAID],
            "The BTC that arrives and the BTC paid for differ by 0.001, which Beancount's tolerance hides",
            [],
            {"Expenses:Fees": "59.41 USD", "Assets:Cash": "-6000.00 USD"},
            "0.6 BTC",
            "21059.41",
        ),
    ],
    ids=[
        "fee",
        "fee-in-its-own-leg",
        "no-amount",
        "fee-with-no-amount",
        "rebate",
        "fee-and-rebate",
        "repeating",
        "fee-between-cents",
        "fee-under-a-cent",
        "fee-under-a-cent-repeating",
        "second-fee-in-dollars",
        "two-accounts",
        "two-accounts-repeating",
        "swap",
        "swap-with-a-rebate",
        "euros",
        "beside-a-move",
        "beside-a-move-repeating",
        "equity",
        "gross-units",
    ],
)
def test_the_advice_writes_and_the_whole_balance_sells(
    tmp_path: Path,
    content: str,
    postings: list[str],
    values: list[str],
    advised: list[str],
    says: str,
    kept: list[str],
    balances: dict[str, str],
    left: str,
    gain: str,
) -> None:
    ledger = _ledger(tmp_path, content)

    message = _refusal(ledger, *postings)

    assert _advised(message) == advised
    assert says in message
    assert (SAME_VALUE in message) == bool(values)
    assert ("tolerance hides" in message) == ("tolerance hides" in says)
    legs = " | ".join(advised)
    for value in values:
        legs = re.sub(r"COST|VALUE|PRICE", value, legs, count=1)
    assert sum(map(_worth, legs.split(" | "))) == 0, "the parts are not what was paid"
    _write(ledger, *legs.split(" | "), *kept)
    assert _balances(ledger) == balances
    account = advised[0].split()[0]
    _sell_all(ledger, account, left, "1.20" if "EUR" in left else "70000.00")
    assert abs(_gains(ledger)[0] - Decimal(gain)) < Decimal("0.01")  # The report rounds a basis to the cent.
    assert account not in _holdings(ledger)


@pytest.mark.parametrize(
    ("content", "postings", "named", "into", "advised", "says", "balances", "holds"),
    [
        (
            _books(COINS, OTHER_COINS),
            ["Assets:Exchange 0.2 BTC", GIVEN, CASH],
            GIVEN,
            "Assets:Exchange",
            [
                f"{GIVEN} {{31000.00 USD, 2025-01-14}}",
                "Assets:Exchange 0.1 BTC {31000.00 USD, 2025-01-14}",
                "Assets:Exchange 0.1 BTC {60000.00 USD}",
                PAID,
            ],
            "For the units bought beside it, record the cost per unit: 'Assets:Exchange 0.1 BTC {60000.00 USD}'. "
            f"Write what is quoted in BTC in USD instead: '{PAID}'.",
            {"Assets:Cash": "-6000.00 USD"},
            {
                "Assets:Exchange": ["0.1 BTC {31000.00 USD, 2025-01-14}", "0.1 BTC {60000.00 USD, 2025-06-01}"],
                "Assets:Other": ["0.1 BTC {31000.00 USD, 2025-01-14}"],
            },
        ),
        (
            _books(OTHER_COINS),
            ["Assets:Exchange 0.199 BTC", GIVEN, FEE, CASH],
            GIVEN,
            "Assets:Exchange",
            [
                f"{GIVEN} {{31000.00 USD, 2025-01-14}}",
                "Assets:Exchange 0.1 BTC {31000.00 USD, 2025-01-14}",
                COSTED,
                FEE_PAID,
                PAID,
            ],
            "",
            {"Expenses:Fees": "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            {
                "Assets:Exchange": ["0.099 BTC {60000.00 USD, 2025-06-01}", "0.1 BTC {31000.00 USD, 2025-01-14}"],
                "Assets:Other": ["0.1 BTC {31000.00 USD, 2025-01-14}"],
            },
        ),
        # Units with no cost go first, at the purchase's price, and then the oldest lot.
        (
            _books(OTHER_PLAIN, OTHER_COINS, LATER_OTHER_COINS),
            ["Assets:Exchange 0.4 BTC", "Assets:Other -0.3 BTC", CASH],
            "Assets:Other -0.3 BTC",
            "Assets:Exchange",
            [
                f"{GIVEN} {{31000.00 USD, 2025-01-14}}",
                "Assets:Exchange 0.1 BTC {31000.00 USD, 2025-01-14}",
                "Assets:Exchange 0.3 BTC {60000.00 USD}",
                "Assets:Other -0.2 BTC @ 60000.00 USD",
                PAID,
            ],
            "Assets:Other holds 2 BTC lots, taken here oldest first",
            {"Assets:Cash": "-6000.00 USD"},
            {
                "Assets:Exchange": ["0.1 BTC {31000.00 USD, 2025-01-14}", "0.3 BTC {60000.00 USD, 2025-06-01}"],
                "Assets:Other": ["0.1 BTC {31000.00 USD, 2025-01-14}", "0.2 BTC {33000.00 USD, 2025-01-16}"],
            },
        ),
        # An account that gives up more than it holds sends what it holds.
        (
            _books(OTHER_COINS),
            ["Assets:Exchange 0.4 BTC", "Assets:Other -0.3 BTC", CASH],
            "Assets:Other -0.3 BTC",
            "Assets:Exchange",
            [
                "Assets:Other -0.2 BTC {31000.00 USD, 2025-01-14}",
                "Assets:Exchange 0.2 BTC {31000.00 USD, 2025-01-14}",
                "Assets:Exchange 0.1 BTC {60000.00 USD}",
                PAID,
            ],
            "Assets:Other holds only 0.2 BTC at cost, 0.1 fewer than it gives up here.",
            {"Assets:Cash": "-6000.00 USD"},
            {"Assets:Exchange": ["0.1 BTC {60000.00 USD, 2025-06-01}", "0.2 BTC {31000.00 USD, 2025-01-14}"]},
        ),
        # Only the network fee was bought, so nothing else is costed.
        (
            _books(OTHER_COINS),
            [
                "Assets:Exchange 0.0999 BTC",
                GIVEN,
                "Expenses:Fees 0.0002 BTC",
                "Assets:Cash -6.00 USD @@ 0.0001 BTC",
            ],
            GIVEN,
            "Assets:Exchange and Expenses:Fees",
            [
                f"{GIVEN} {{31000.00 USD, 2025-01-14}}",
                "Assets:Exchange 0.0999 BTC {31000.00 USD, 2025-01-14}",
                "Expenses:Fees 0.0001 BTC {31000.00 USD, 2025-01-14}",
                "Expenses:Fees 6.00 USD",
                "Assets:Cash -6.00 USD",
            ],
            "",
            {"Expenses:Fees": "6.00 USD, 0.0001 BTC {31000.00 USD, 2025-01-14}", "Assets:Cash": "-6.00 USD"},
            {
                "Assets:Exchange": ["0.0999 BTC {31000.00 USD, 2025-01-14}"],
                "Assets:Other": ["0.1 BTC {31000.00 USD, 2025-01-14}"],
            },
        ),
    ],
    ids=["purchase", "purchase-with-a-fee", "lots-and-units-with-no-cost", "more-than-it-holds", "network-fee"],
)
def test_a_lot_given_up_beside_the_purchase_is_moved_with_its_cost(
    tmp_path: Path,
    content: str,
    postings: list[str],
    named: str,
    into: str,
    advised: list[str],
    says: str,
    balances: dict[str, str],
    holds: dict[str, list[str]],
) -> None:
    ledger = _ledger(tmp_path, content)
    kept = _holdings(ledger).get("Assets:Exchange", [])

    message = _refusal(ledger, *postings)

    assert message.startswith(f"Write rejected: {named} {MOVES.format(into=into)} For a transfer, name ")
    assert _advised(message) == advised
    assert says in message
    _write(ledger, *advised)
    assert _balances(ledger) == balances
    assert _holdings(ledger) == {**holds, "Assets:Exchange": sorted([*kept, *holds["Assets:Exchange"]])}


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        # Income, a refund or a move in the coin, with no purchase that stays beside the lot.
        (_books(COINS), ["Assets:Exchange 0.01 BTC", "Income:Staking -0.01 BTC"]),
        (_books(COINS), ["Assets:Exchange 0.001 BTC", "Expenses:Fees -0.001 BTC"]),
        (
            _books(COINS),
            ["Assets:Exchange 0.01 BTC", "Income:Staking -0.01 BTC", "Expenses:Food 0.1 BTC", CASH],
        ),
        (_books(COINS), ["Expenses:Food 0.099 BTC", FEE, CASH]),
        (_books(COINS, OTHER_PLAIN), [NET, FEE, GIVEN]),
        (
            _books(COINS, OTHER_PLAIN),
            [GOT, GIVEN, "Expenses:Fees 0.0001 BTC", "Assets:Cash -6.00 USD @@ 0.0001 BTC"],
        ),
        (_books(COINS), [GOT, "Assets:Exchange -0.1 BTC", "Assets:Other 0.099 BTC", FEE, CASH]),
        # A fee paid from units held with no cost.
        (_books(STAKED), ["Assets:Exchange -0.001 BTC", FEE]),
        (_books(COINS, STAKED), ["Assets:Exchange -0.001 BTC", FEE]),
        # No lot of the coin in the account that takes it.
        (_books(ETH), [NET, FEE, CASH]),
        (_books(ETH), [NET, FEE, SWAPPED]),
        (_books(STAKED), [NET, FEE, CASH]),
        (_books(STAKED), ["Assets:Exchange 0.1005 BTC", "Income:Staking -0.0005 BTC", CASH]),
        (_books(COINS, SOLD), [NET, FEE, CASH]),
        (_books(COINS), ["Assets:Other 0.099 BTC", FEE, CASH]),
        (
            _books(PLAIN_EUROS),
            ["Assets:Euros 990.00 EUR", "Expenses:Fees 10.00 EUR", "Assets:Cash -1100.00 USD @@ 1000.00 EUR"],
        ),
        # No lot is matched, or a posting at cost could not match.
        (_books(COINS, booking=' "NONE"'), [NET, FEE, CASH]),
        (_books(COINS, OTHER_COINS, option='option "booking_method" "NONE"'), ["Assets:Exchange 0.2 BTC", GIVEN, CASH]),
        (
            _books(COINS, OTHER_COINS, option='option "booking_method" "AVERAGE"'),
            ["Assets:Exchange 0.2 BTC", GIVEN, CASH],
        ),
        (_books(COINS, COVERED), [NET, FEE, CASH]),
        (_books(SHORT), [NET, FEE, CASH]),
        # The cost is given already.
        (_books(COINS), [COSTED, FEE_PAID, PAID]),
        (_books(COINS), [COSTED, f"{FEE} @ 60000.00 USD", PAID]),
        # A lot costed in the coin received is sold in it: no form in dollars could write it.
        (
            _books(EUROS, SAP_IN_EUROS),
            [
                "Assets:Stock -10 SAP {100.00 EUR} @ 110.00 EUR",
                "Assets:Euros 1090.00 EUR",
                "Expenses:Fees 10.00 EUR",
                "Income:Gains -100.00 EUR",
            ],
        ),
    ],
    ids=[
        "reward",
        "refund",
        "reward-beside-a-purchase-spent",
        "purchase-spent",
        "move-with-a-fee",
        "move-with-a-fee-bought",
        "passing-through",
        "fee-from-units-with-no-cost",
        "fee-from-units-with-no-cost-beside-a-lot",
        "no-lots",
        "no-lots-swap",
        "held-with-no-cost",
        "held-with-no-cost-rebate",
        "lots-sold",
        "lots-in-another-account",
        "plain-euros",
        "none-account-booking",
        "none-booking-beside-a-lot-given-up",
        "average-booking-beside-a-lot-given-up",
        "covering-an-uncosted-short",
        "covering-a-short-at-cost",
        "cost-given",
        "cost-and-fee-price-given",
        "lot-costed-in-the-euros-received",
    ],
)
def test_an_entry_that_needs_no_cost_is_still_written(tmp_path: Path, content: str, postings: list[str]) -> None:
    ledger = _ledger(tmp_path, content)

    _write(ledger, *postings)

    assert '"Swap"' in ledger.read_text()


@pytest.mark.parametrize(
    ("content", "postings", "says"),
    [
        (_books(COINS, ETH_AT_COST), [NET, FEE, SWAPPED], SELLS),
        (
            _books(COINS),
            [f"{NET} @ 60000.00 USD", f"{FEE} @ 60000.00 USD", PAID],
            f"Write rejected: {NET} @ 60000.00 USD buys BTC that Assets:Exchange holds at cost for a price alone, "
            "which Beancount books as BTC with no cost basis beside the lot: a sale at cost cannot reduce those units "
            f"and no gain is booked on them. For a purchase, record the cost per unit: '{COSTED}'.",
        ),
        (
            _books(COINS),
            [NET, "Expenses:Fees", CASH],
            f"Write rejected: {NET} buys BTC that Assets:Exchange holds at cost with neither a cost nor a price, and "
            "Beancount balanced it by filling Expenses:Fees, which was given no amount, with 0.001 BTC: the units have "
            "no cost basis beside the lot and a sale at cost cannot reduce them. For a purchase, record the cost per "
            "unit: 'Assets:Exchange 0.099 BTC {COST USD}'.",
        ),
    ],
    ids=["paid-with-a-lot", "priced", "fee-with-no-amount-in-an-account-new-to-the-coin"],
)
def test_other_refusals_keep_their_words(tmp_path: Path, content: str, postings: list[str], says: str) -> None:
    assert _refusal(_ledger(tmp_path, content), *postings) == says


@pytest.mark.parametrize(
    "postings", [[NET, FEE, CASH], ["Assets:Exchange 0.2 BTC", GIVEN, CASH]], ids=["fee", "lot-given-up"]
)
def test_a_gains_leg_typed_beside_it_is_still_a_zero_net_one(tmp_path: Path, postings: list[str]) -> None:
    content = _books(COINS, OTHER_COINS)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    legs = [tuple(posting.split(" ", 1)) for posting in postings]
    rows.write_text(json.dumps([_row("2025-06-01", *legs, ("Income:Gains", None)), _row("2025-06-02", *legs)]))

    result = _add(ledger, *postings, "Income:Gains")
    bulk = _bea(tmp_path, "--json", "--file", str(ledger), "add", "transactions", "--from", str(rows))

    assert result.returncode == 2
    assert " ".join(result.stderr.split()).startswith(f"Error: {ZERO_NET}")
    details = json.loads(bulk.stderr)["error"]["details"]
    assert [detail.startswith(f"Row 1: {ZERO_NET}") for detail in details].count(True) == 1
    assert [detail.startswith("Row 2, postings.") for detail in details].count(True) == 1
    assert len(details) == 2
    assert ledger.read_text() == content


def test_bulk_rows_are_refused_per_row_and_partial_writes_the_rest(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    cash = ("Assets:Cash", "-6000.00 USD @@ 0.1 BTC")
    fee = ("Expenses:Fees", "0.001 BTC")
    # The last is judged after the rows before it as they should have been written, so it is given both new lots.
    written = [
        _row("2025-06-01", ("Expenses:Fees", "5 USD"), ("Assets:Cash", "-5 USD")),
        _row("2025-06-02", ("Assets:Exchange", "0.099 BTC"), fee, cash),
        _row("2025-06-03", cash, fee, ("Assets:Exchange", None)),
        _row("2025-06-04", ("Assets:Exchange", "-0.698 BTC"), ("Assets:Other", "0.698 BTC")),
    ]
    rows.write_text(json.dumps(written))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    whole = _bea(tmp_path, *args)
    assert whole.returncode == 1, whole.stdout
    typed, unstated, transfer = json.loads(whole.stderr)["error"]["details"]
    assert typed == f"Row 2, postings.0: {REFUSAL}"
    assert unstated.startswith("Row 3, postings.2: Assets:Exchange was given no amount, so Beancount filled in 0.099")
    assert unstated.endswith(HINT)
    assert transfer.startswith("Row 4, postings.0: 'Assets:Exchange -0.698 BTC' moves BTC")
    for day in ("2025-06-02", "2025-06-03"):
        assert f"'Assets:Other 0.099 BTC {{60000.00 USD, {day}}}'" in transfer
    assert ledger.read_text() == content

    partial = _bea(tmp_path, *args, "--partial")
    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["message"] == "Added 1 of 4 transactions; 3 rows were rejected."
    assert error["result"]["written_rows"] == [0]
    assert "BTC" not in ledger.read_text()[len(content) :]


def test_import_marks_the_purchase_invalid(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "swap.txt").write_text(_entry("2025-06-01", NET, FEE, CASH, narration="Buy"))
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "swap.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    runner = CliRunner()

    payload: dict[str, Any] = json.loads(runner.invoke(app, args).stdout)

    [row] = (payload.get("data") or payload["error"]["result"])["rows"]
    assert row["status"] == "invalid"
    assert REFUSAL in row["reason"]
    assert runner.invoke(app, [*args, "--apply"]).exit_code == 1
    assert ledger.read_text() == content
