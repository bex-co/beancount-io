"""Units held at cost that pay for others quoted in them are refused with the sale form (w1/703).

`-0.1 BTC` beside `2 ETH @ 0.05 BTC`, as an exchange quotes the pair, balances,
and Beancount reduces no lot for it. It was written with exit 0 and no warning:
the account kept `0.5 BTC {30000.00 USD}` beside `-0.1 BTC`, and `report
capital-gains` never listed the swap. Quoted the other way round (`-0.1 BTC @
20 ETH`) it was refused already. Units held with no cost still pay as typed.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from typer.testing import CliRunner

from bea_engine import managed_load, protocol
from bea_engine.ledger import appending
from cli.ask.agent import BqlDeps, WritePermission, make_agent
from cli.main import app
from tests.test_uncosted_sale_refused import ZERO_NET, _bea

OPENS = """option "operating_currency" "{operating}"
{option}
2025-01-01 open Assets:Exchange{booking}
2025-01-01 open Assets:Other
2025-01-01 open Assets:Euros
2025-01-01 open Assets:Stock
2025-01-01 open Assets:Cash
2025-01-01 open Expenses:Fees
2025-01-01 open Expenses:Food
2025-01-01 open Income:Gains
2025-01-01 open Income:Staking
2025-01-01 open Equity:Opening

"""


def _entry(date: str, *legs: str, narration: str = "Entry") -> str:
    return f'{date} * "{narration}"\n' + "".join(f"  {leg}\n" for leg in legs) + "\n"


def _books(*entries: str, option: str = "", booking: str = "", operating: str = "USD") -> str:
    return OPENS.format(option=option, booking=booking, operating=operating) + "".join(entries)


COINS = _entry("2025-01-10", "Assets:Exchange  0.5 BTC {30000.00 USD}", "Assets:Cash  -15000.00 USD")
LATER_COINS = _entry("2025-02-10", "Assets:Exchange  0.5 BTC {40000.00 USD}", "Assets:Cash  -20000.00 USD")
EUROS = _entry("2025-01-10", "Assets:Euros  2000.00 EUR {1.05 USD}", "Assets:Cash  -2100.00 USD")
PLAIN_EUROS = _entry("2025-01-10", "Assets:Euros  2000.00 EUR", "Equity:Opening  -2000.00 EUR")
STAKED = _entry("2025-01-15", "Assets:Exchange  0.05 BTC", "Income:Staking  -0.05 BTC")
STAKED_MORE = _entry("2025-01-15", "Assets:Exchange  0.2 BTC", "Income:Staking  -0.2 BTC")

PAID = "Assets:Exchange -0.1 BTC"
SWAP = ["Assets:Exchange 2 ETH @ 0.05 BTC", PAID]
LOT = "{30000.00 USD, 2025-01-10}"
LATER = "{40000.00 USD, 2025-02-10}"
EURO_LOT = "{1.05 USD, 2025-01-10}"
SOLD = f"Assets:Exchange -0.1 BTC {LOT} @ PRICE USD"
BOUGHT = "Assets:Exchange 2 ETH {COST USD}"
TAIL = (
    "gives up {paid} that {account} holds at cost for {bought} quoted in {paid}, with neither a lot nor a price of its "
    "own, which Beancount books as a new {paid} short beside the lot: the lot stays whole and no gain is booked."
)
COIN_TAIL = TAIL.format(paid="BTC", account="Assets:Exchange", bought="ETH")
FORM = (
    "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance: "
    "{legs} and an income account such as 'Income:Gains' with no amount."
)
SAME_VALUE = (
    "Give what is paid and what it buys the same total value in USD: Beancount reduces a lot only at a price in its "
    "cost currency."
)
HINT = f"{FORM.format(legs=f"'{SOLD}', '{BOUGHT}'")} {SAME_VALUE}"
REFUSAL = f"'{PAID}' {COIN_TAIL} {HINT}"


def _ledger(tmp_path: Path, content: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _add(ledger: Path, *postings: str, json_output: bool = False) -> Any:
    args = ["--json"] if json_output else []
    args += ["--file", str(ledger), "add", "transaction", "Swap", "--date", "2025-06-01"]
    return _bea(ledger.parent, *args, *[arg for posting in postings for arg in ("--posting", posting)])


def _write(ledger: Path, *postings: str) -> None:
    appending.answer(ledger, _entry("2025-06-01", *postings, narration="Swap"))


def _refusal(ledger: Path, *postings: str) -> str:
    before = ledger.read_text()
    with pytest.raises(protocol.UsageError) as refused:
        _write(ledger, *postings)
    assert ledger.read_text() == before
    return str(refused.value)


def _advised(message: str) -> list[str]:
    """Every posting the refusal says to write, the gains leg last."""
    form = re.search(r"with a gains leg to balance: (.*?) and (?:an income account such as )?'(\S+)' with no", message)
    assert form is not None, message
    amounts = re.search(r"without an amount, so write (.*)\.", message)
    return [*re.findall(r"'([^']*)'", form[1] + (amounts[1] if amounts else "")), form[2]]


def _holdings(ledger: Path) -> dict[str, list[str]]:
    """What each asset account holds, cash apart, and the gain booked."""
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory

    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors, errors
    held: dict[str, Inventory] = {}
    for entry in entries:
        for posting in entry.postings if isinstance(entry, Transaction) else ():
            if posting.account.startswith("Assets:") and posting.account != "Assets:Cash":
                held.setdefault(posting.account, Inventory()).add_position(posting)
    return {account: sorted(map(str, lots)) for account, lots in held.items() if not lots.is_empty()}


def _gains(ledger: Path) -> tuple[Decimal, list[str]]:
    """The gain `report capital-gains` gives, which the gains account has to match, and each lot's purchase date."""
    from beancount.core.data import Transaction

    args = ["--file", str(ledger), "--json", "report", "capital-gains"]
    data = json.loads(CliRunner().invoke(app, args).stdout)["data"]
    booked = sum(
        (
            -posting.units.number
            for entry in managed_load.load_file(ledger)[0]
            for posting in (entry.postings if isinstance(entry, Transaction) else ())
            if posting.account == "Income:Gains"
        ),
        Decimal(0),
    )
    reported = Decimal(data["totals"]["one_year_or_less"].get("USD", "0"))
    assert abs(booked - reported) < Decimal("0.01"), data
    return reported, [sale["acquired"] for sale in data["rows"]]


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize("booking", ["", ' "FIFO"'], ids=["strict", "fifo"])
def test_a_swap_quoted_in_the_coin_paid_is_refused_with_its_lot(
    tmp_path: Path, booking: str, json_output: bool
) -> None:
    content = _books(COINS, booking=booking)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *SWAP, json_output=json_output)

    assert result.returncode == 2, result.stdout + result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        message = error["message"]
    else:
        message = " ".join(result.stderr.split()).removeprefix("Error: ")
    assert message == f"--posting 2 {REFUSAL} Nothing was written."
    assert ledger.read_text() == content


def test_following_the_advice_reduces_the_lot_and_reports_the_gain(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(COINS))
    advised = _advised(" ".join(_add(ledger, *SWAP).stderr.split()))
    assert advised == [SOLD, BOUGHT, "Income:Gains"]

    written = _add(ledger, *[leg.replace("PRICE", "60000.00").replace("COST", "3000.00") for leg in advised])

    assert written.returncode == 0, written.stderr
    assert _holdings(ledger) == {"Assets:Exchange": [f"0.4 BTC {LOT}", "2 ETH {3000.00 USD, 2025-06-01}"]}
    assert _gains(ledger) == (Decimal("3000"), ["2025-01-10"])


FEE = "Expenses:Fees 0.001 BTC"
ETH_ELSEWHERE = _entry("2025-01-11", "Assets:Exchange  5 ETH {2000.00 USD}", "Assets:Cash  -10000.00 USD")
ETH_PLAIN = _entry("2025-01-11", "Assets:Exchange  5 ETH", "Income:Staking  -5 ETH")
LABELED = _entry(
    "2025-01-10",
    'Assets:Exchange  0.2 BTC {30000.00 USD, "cold"}',
    "Assets:Exchange  0.3 BTC {30000.00 USD}",
    "Assets:Cash  -15000.00 USD",
)
EURO_COINS = _entry("2025-02-10", "Assets:Exchange  0.5 BTC {28000.00 EUR}", "Equity:Opening  -14000.00 EUR")
TWELVE = ["Assets:Exchange 12 ETH @ 0.05 BTC", "Assets:Exchange -0.6 BTC"]
EURO_SALE = ["Assets:Cash 1100.00 USD @@ 1000.00 EUR", "Assets:Euros -1000.00 EUR"]


@pytest.mark.parametrize(
    ("content", "postings", "values", "advised", "says", "kept", "gain"),
    [
        # Every way to quote the coins bought in the coin paid, and to leave the amount paid out.
        *(
            (_books(COINS), [bought, paid], ["60000", "3000"], [SOLD, BOUGHT], says, [], "3000")
            for bought, paid, says in [
                ("Assets:Exchange 2 ETH @@ 0.1 BTC", PAID, COIN_TAIL),
                ("Assets:Exchange 2 ETH {0.05 BTC}", PAID, COIN_TAIL),
                ("Assets:Exchange 2 ETH {{0.1 BTC}}", PAID, COIN_TAIL),
                ("Assets:Exchange 2 ETH {}", PAID, COIN_TAIL),
                (SWAP[0], "Assets:Exchange", "was given no amount, so Beancount filled in -0.1 BTC. That gives up BTC"),
                ("Assets:Exchange 2 ETH {0.05 BTC}", "Assets:Exchange", "filled in -0.1 BTC. That gives up BTC"),
            ]
        ),
        # A total that repeats per unit fills the leg with the amount meant, not 28 digits of it.
        (
            _books(COINS),
            ["Assets:Exchange 3 ETH @@ 0.1 BTC", "Assets:Exchange"],
            ["60000", "2000"],
            [SOLD, "Assets:Exchange 3 ETH {COST USD}"],
            "filled in -0.1 BTC.",
            [],
            "3000",
        ),
        # A stock bought in euros held at cost, euros sold for dollars, and dollars spent abroad.
        (
            _books(EUROS),
            ["Assets:Stock 10 SAP {100.00 EUR}", "Assets:Euros -1000.00 EUR"],
            ["1.10", "110.00"],
            [f"Assets:Euros -1000.00 EUR {EURO_LOT} @ PRICE USD", "Assets:Stock 10 SAP {COST USD}"],
            TAIL.format(paid="EUR", account="Assets:Euros", bought="SAP"),
            [],
            "50",
        ),
        (
            _books(EUROS),
            EURO_SALE,
            [],
            [f"Assets:Euros -1000.00 EUR {EURO_LOT} @ 1.1 USD", "Assets:Cash 1100.00 USD"],
            "",
            [],
            "50",
        ),
        (
            _books(EUROS),
            ["Assets:Cash 1100.00 USD @@ 1000.33 EUR", "Assets:Euros -1000.33 EUR"],
            [],
            [f"Assets:Euros -1000.33 EUR {EURO_LOT} @@ 1100.00 USD", "Assets:Cash 1100.00 USD"],
            "",
            [],
            "49.6535",
        ),
        (
            _books(EUROS),
            ["Expenses:Food 3000 JPY @@ 20.00 EUR", "Assets:Euros -20.00 EUR"],
            ["1.20", "0.008"],
            [f"Assets:Euros -20.00 EUR {EURO_LOT} @ PRICE USD", "Expenses:Food 3000 JPY @ PRICE USD"],
            "",
            [],
            "3",
        ),
        # A fee in the coin paid is an expense at its value, stated, left out, or worked out from the sale.
        (
            _books(COINS),
            [SWAP[0], FEE, "Assets:Exchange -0.101 BTC"],
            ["60000", "3000", "60"],
            [f"Assets:Exchange -0.101 BTC {LOT} @ PRICE USD", BOUGHT, "Expenses:Fees VALUE USD"],
            "",
            [],
            "3030",
        ),
        (
            _books(COINS),
            [*SWAP, FEE, "Assets:Exchange -0.001 BTC"],
            ["60000", "3000", "60"],
            [f"Assets:Exchange -0.101 BTC {LOT} @ PRICE USD", BOUGHT, "Expenses:Fees VALUE USD"],
            "",
            [],
            "3030",
        ),
        (
            _books(COINS),
            [SWAP[0], "Assets:Exchange -0.101 BTC", "Expenses:Fees"],
            ["60000", "3000", "60"],
            [f"Assets:Exchange -0.101 BTC {LOT} @ PRICE USD", BOUGHT, "Expenses:Fees VALUE USD"],
            COIN_TAIL,
            [],
            "3030",
        ),
        (
            _books(EUROS),
            [EURO_SALE[0], "Expenses:Fees 5.00 EUR", "Assets:Euros -1005.00 EUR"],
            [],
            [
                f"Assets:Euros -1005.00 EUR {EURO_LOT} @ 1.1 USD",
                "Assets:Cash 1100.00 USD",
                "Expenses:Fees 5.500 USD",
            ],
            "",
            [],
            "50.25",
        ),
        # Coins that go to another account beside the swap take their lot along.
        (
            _books(COINS),
            ["Assets:Other 2 ETH @ 0.05 BTC", PAID],
            ["60000", "3000"],
            [SOLD, "Assets:Other 2 ETH {COST USD}"],
            "",
            [],
            "3000",
        ),
        (
            _books(COINS),
            [SWAP[0], "Assets:Other 0.1 BTC", "Assets:Exchange -0.2 BTC"],
            ["60000", "3000"],
            [SOLD, f"{PAID} {LOT}", f"Assets:Other 0.1 BTC {LOT}", BOUGHT],
            "",
            [],
            "3000",
        ),
        # Several lots, in the order of the account's booking.
        (
            _books(COINS, LATER_COINS),
            TWELVE,
            ["60000", "60000", "3000"],
            [
                f"Assets:Exchange -0.5 BTC {LOT} @ PRICE USD",
                f"Assets:Exchange -0.1 BTC {LATER} @ PRICE USD",
                "Assets:Exchange 12 ETH {COST USD}",
            ],
            "Assets:Exchange holds 2 BTC lots, taken here oldest first; name the lots that were given up if they",
            [],
            "17000",
        ),
        (
            _books(COINS, LATER_COINS, booking=' "LIFO"'),
            SWAP,
            ["60000", "3000"],
            [f"{PAID} {LATER} @ PRICE USD", BOUGHT],
            "taken here newest first",
            [],
            "2000",
        ),
        (
            _books(LABELED),
            ["Assets:Exchange 6 ETH @ 0.05 BTC", "Assets:Exchange -0.3 BTC"],
            ["60000", "60000", "3000"],
            [
                'Assets:Exchange -0.2 BTC {30000.00 USD, 2025-01-10, "cold"} @ PRICE USD',
                SOLD,
                "Assets:Exchange 6 ETH {COST USD}",
            ],
            "reduce each lot and price it",
            [],
            "9000",
        ),
        # Only what the units held with no cost do not cover needs the lot.
        (
            _books(COINS, STAKED),
            SWAP,
            ["60000", "60000", "3000"],
            [
                f"Assets:Exchange -0.05 BTC {LOT} @ PRICE USD",
                "Assets:Exchange -0.05 BTC @ PRICE USD",
                BOUGHT,
            ],
            "The 0.05 BTC Assets:Exchange holds with no cost go without one.",
            [],
            "1500",
        ),
        (
            _books(COINS),
            TWELVE,
            ["60000", "2500"],
            [f"Assets:Exchange -0.5 BTC {LOT} @ PRICE USD", "Assets:Exchange 12 ETH {COST USD}"],
            "Assets:Exchange holds only 0.5 BTC at cost, 0.1 fewer than it gives up here.",
            [],
            "15000",
        ),
        # Coins held at cost already are bought at a cost, not at the one in BTC; coins held without one are not.
        (_books(COINS, ETH_ELSEWHERE), SWAP, ["60000", "3000"], [SOLD, BOUGHT], COIN_TAIL, [], "3000"),
        (
            _books(COINS, ETH_PLAIN),
            SWAP,
            ["60000", "3000"],
            [SOLD, "Assets:Exchange 2 ETH @ PRICE USD"],
            COIN_TAIL,
            [],
            "3000",
        ),
        (
            _books(COINS),
            ['Assets:Exchange 2 ETH {0.05 BTC, 2025-05-30, "desk"}', PAID],
            ["60000", "3000"],
            [SOLD, 'Assets:Exchange 2 ETH {COST USD, 2025-05-30, "desk"}'],
            "",
            [],
            "3000",
        ),
        # The legs beside it are kept, and only the gains leg goes without an amount.
        (
            _books(COINS),
            [*SWAP, "Expenses:Fees 5 USD", "Assets:Cash"],
            ["60000", "3000"],
            [SOLD, BOUGHT, "Assets:Cash -5 USD"],
            "Keep the other postings. Only the gains leg goes without an amount, so write 'Assets:Cash -5 USD'.",
            ["Expenses:Fees 5 USD"],
            "3000",
        ),
    ],
    ids=[
        "total-price",
        "cost",
        "total-cost",
        "empty-cost",
        "paid-with-no-amount",
        "cost-paid-with-no-amount",
        "repeating-price-with-no-amount",
        "stock-in-euros",
        "euros-sold",
        "euros-sold-at-a-repeating-price",
        "foreign-expense",
        "fee",
        "fee-in-its-own-leg",
        "fee-with-no-amount",
        "fee-on-euros-sold",
        "into-another-account",
        "beside-a-transfer",
        "two-lots",
        "newest-lot",
        "labeled-lots",
        "partly-held-with-no-cost",
        "more-than-held",
        "bought-coin-held-at-cost",
        "bought-coin-held-with-no-cost",
        "dated-and-labeled-purchase",
        "cash-fee",
    ],
)
def test_each_refused_payment_is_given_postings_that_write(
    tmp_path: Path,
    content: str,
    postings: list[str],
    values: list[str],
    advised: list[str],
    says: str,
    kept: list[str],
    gain: str,
) -> None:
    ledger = _ledger(tmp_path, content)

    message = _refusal(ledger, *postings)

    assert _advised(message) == [*advised, "Income:Gains"]
    assert says in message
    assert (SAME_VALUE in message) == bool(values)
    legs = " | ".join(_advised(message))
    for value in values:
        legs = re.sub(r"PRICE|COST|VALUE", value, legs, count=1)
    _write(ledger, *legs.split(" | "), *kept)
    assert not [lot for lots in _holdings(ledger).values() for lot in lots if lot.startswith("-")]
    assert _gains(ledger)[0] == Decimal(gain)


def test_lots_costed_in_two_currencies_split_what_they_buy(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(COINS, EURO_COINS))

    message = _refusal(ledger, *TWELVE)

    assert _advised(message) == [
        f"Assets:Exchange -0.5 BTC {LOT} @ PRICE USD",
        "Assets:Exchange -0.1 BTC {28000.00 EUR, 2025-02-10} @ PRICE EUR",
        "Assets:Exchange UNITS ETH {COST USD}",
        "Assets:Exchange UNITS ETH {COST EUR}",
        "Income:Gains",
    ]
    assert "Split the units bought between USD and EUR, which those lots are costed in." in message
    _write(
        ledger,
        f"Assets:Exchange -0.5 BTC {LOT} @ 60000 USD",
        "Assets:Exchange -0.1 BTC {28000.00 EUR, 2025-02-10} @ 50000 EUR",
        "Assets:Exchange 10 ETH {3000 USD}",
        "Assets:Exchange 2 ETH {2500 EUR}",
        "Income:Gains",
    )
    assert [lot for lot in _holdings(ledger)["Assets:Exchange"] if "BTC" in lot] == [
        "0.4 BTC {28000.00 EUR, 2025-02-10}"
    ]


SHORT = _entry("2025-01-10", "Assets:Exchange  -0.5 BTC {30000.00 USD}", "Assets:Cash  15000.00 USD")
OTHER_SHORT = _entry("2025-01-12", "Assets:Other  -1 BTC {31000.00 USD}", "Assets:Cash  31000.00 USD")
WRITTEN = _entry("2025-03-01", *SWAP)
ETH_IN_BTC = _entry("2025-01-11", "Assets:Exchange  5 ETH {0.04 BTC}", "Equity:Opening  -0.2 BTC")


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        (_books(STAKED_MORE), SWAP),
        (_books(COINS, STAKED_MORE), SWAP),
        (_books(COINS, STAKED_MORE), [SWAP[0], "Assets:Exchange"]),
        (_books(COINS, STAKED_MORE), [SWAP[0], FEE, "Assets:Exchange -0.101 BTC"]),
        (_books(COINS), [SWAP[0], "Assets:Other -0.1 BTC"]),
        (_books(COINS), ["Assets:Other 2 ETH @ 0.05 BTC", "Assets:Other"]),
        (_books(SHORT), SWAP),
        (_books(SHORT), ["Assets:Exchange -2 ETH @ 0.05 BTC", "Assets:Exchange 0.1 BTC"]),
        (_books(COINS, OTHER_SHORT), [SWAP[0], "Assets:Other 0.1 BTC", "Assets:Exchange -0.2 BTC"]),
        (_books(COINS, booking=' "NONE"'), SWAP),
        (_books(COINS, option='option "booking_method" "NONE"'), SWAP),
        (_books(COINS, option='option "booking_method" "AVERAGE"'), SWAP),
        (_books(PLAIN_EUROS), ["Assets:Stock 10 SAP {100.00 EUR}", "Assets:Euros -1000.00 EUR"]),
        (_books(PLAIN_EUROS), EURO_SALE),
        (_books(COINS), ["Assets:Stock 10 VTI {100.00 USD}", "Assets:Cash -1000.00 USD"]),
        (_books(COINS), ["Assets:Stock 10 VTI {100.00 USD}", "Assets:Cash"]),
        (_books(COINS), [f"{PAID} {LOT} @ 60000 USD", "Assets:Exchange 2 ETH {3000 USD}", "Income:Gains"]),
        (_books(COINS), [f"{PAID} {{}} @ 60000 USD", "Assets:Exchange 2 ETH @ 3000 USD", "Income:Gains"]),
        # Trading accounts: the lot is given up at cost, and an account that holds no lots balances the coins.
        (
            _books(COINS),
            [f"{PAID} {LOT}", SWAP[0], "Equity:Opening -0.1 BTC", "Equity:Opening 3000.00 USD"],
        ),
        (_books(COINS, WRITTEN), ["Assets:Exchange 0.1 BTC", "Assets:Exchange -2 ETH @ 0.05 BTC"]),
        (_books(COINS, WRITTEN), ["Assets:Stock 1 VTI {100 USD}", "Assets:Cash -100 USD"]),
        # A lot costed in BTC is sold in BTC: no form in dollars could write it.
        (
            _books(COINS, ETH_IN_BTC),
            [
                "Assets:Exchange -2 ETH {0.04 BTC}",
                "Assets:Exchange 10 SOL {0.02 BTC}",
                "Assets:Exchange -0.12 BTC",
            ],
        ),
    ],
    ids=[
        "held-with-no-cost",
        "held-with-no-cost-beside-a-lot",
        "held-with-no-cost-and-no-amount",
        "held-with-no-cost-with-a-fee",
        "paid-from-an-account-with-no-lots",
        "no-lots-and-no-amount",
        "deliberate-short",
        "covering-a-short",
        "another-account-short-of-it",
        "none-account-booking",
        "none-booking",
        "average-booking",
        "stock-in-plain-euros",
        "plain-euros-sold",
        "stock-in-dollars",
        "stock-in-dollars-with-no-amount",
        "lot-named",
        "lot-named-with-an-empty-cost",
        "trading-accounts",
        "undoing-a-written-swap",
        "unrelated-to-a-written-swap",
        "selling-a-lot-costed-in-the-coin",
    ],
)
def test_a_payment_that_needs_no_lot_is_still_written(tmp_path: Path, content: str, postings: list[str]) -> None:
    ledger = _ledger(tmp_path, content)

    _write(ledger, *postings)

    assert '"Swap"' in ledger.read_text()


@pytest.mark.parametrize(
    ("content", "postings", "says"),
    [
        (
            _books(COINS),
            ["Assets:Exchange -0.1 BTC @ 20 ETH", "Assets:Exchange 2 ETH"],
            "Write rejected: Assets:Exchange -0.1 BTC @ 20 ETH sells BTC that Assets:Exchange holds at cost for a "
            "price alone, which Beancount books as a new BTC short beside the lot: the lot stays whole and no gain is "
            "booked. For a sale of shares held at cost, price it in its lot's currency: Assets:Exchange holds BTC only "
            "at a cost in USD, and Beancount reduces a lot only at a price in its cost currency, not at one in ETH. "
            "Price the sale in USD, and the ETH proceeds at their USD rate, with a gains leg to balance.",
        ),
        (
            _books(COINS, ETH_ELSEWHERE),
            [SWAP[0], "Assets:Other -0.1 BTC"],
            "Write rejected: Assets:Exchange 2 ETH @ 0.05 BTC buys ETH that Assets:Exchange holds at cost for a price "
            "alone, which Beancount books as ETH with no cost basis beside the lot: a sale at cost cannot reduce those "
            "units and no gain is booked on them. For a purchase, record the cost per unit: 'Assets:Exchange 2 ETH "
            "{0.05 BTC}'.",
        ),
    ],
    ids=["quoted-the-other-way", "purchase-paid-from-elsewhere"],
)
def test_other_refusals_keep_their_words(tmp_path: Path, content: str, postings: list[str], says: str) -> None:
    assert _refusal(_ledger(tmp_path, content), *postings) == says


def _row(date: str, *legs: tuple[str, str | None]) -> dict[str, Any]:
    postings = [{"account": account, **({"amount": amount} if amount else {})} for account, amount in legs]
    return {"date": date, "narration": "Swap", "postings": postings}


def test_a_gains_leg_typed_beside_the_swap_is_told_the_sale_form_not_the_zero_net_one(tmp_path: Path) -> None:
    content = _books(COINS, PLAIN_EUROS)
    ledger = _ledger(tmp_path, content)

    swapped = _add(ledger, "Assets:Exchange 2 ETH {0.05 BTC}", PAID, "Income:Gains")
    plain = _add(ledger, "Assets:Stock 10 SAP {100.00 EUR}", "Assets:Euros -1000.00 EUR", "Income:Gains")

    assert (swapped.returncode, plain.returncode) == (2, 2)
    assert f"--posting 2 {REFUSAL} Nothing was written." in " ".join(swapped.stderr.split())
    assert ZERO_NET in " ".join(plain.stderr.split())
    rows = tmp_path / "rows.json"
    gains = ("Income:Gains", None)
    swap = _row("2025-06-01", ("Assets:Exchange", "2 ETH {0.05 BTC}"), ("Assets:Exchange", "-0.1 BTC"), gains)
    stock = _row("2025-06-02", ("Assets:Stock", "10 SAP {100.00 EUR}"), ("Assets:Euros", "-1000.00 EUR"), gains)
    rows.write_text(json.dumps([swap, stock]))
    bulk = _bea(tmp_path, "--json", "--file", str(ledger), "add", "transactions", "--from", str(rows))
    swapped_row, plain_row = json.loads(bulk.stderr)["error"]["details"]
    assert swapped_row == f"Row 1, postings.1: {REFUSAL}"
    assert plain_row.startswith(f"Row 2: {ZERO_NET}")
    assert ledger.read_text() == content


@pytest.mark.parametrize("quote", ["@ 0.05 BTC", "{0.05 BTC}"], ids=["price", "cost"])
def test_bulk_rows_are_refused_per_row_and_partial_writes_the_rest(tmp_path: Path, quote: str) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    fee = _row("2025-06-02", ("Expenses:Fees", "5 USD"), ("Assets:Cash", "-5 USD"))
    swap = _row("2025-06-01", ("Assets:Exchange", f"2 ETH {quote}"), ("Assets:Exchange", "-0.1 BTC"))
    rows.write_text(json.dumps([fee, swap]))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    whole = _bea(tmp_path, *args)
    assert whole.returncode == 1, whole.stdout
    assert json.loads(whole.stderr)["error"]["details"] == [f"Row 2, postings.1: {REFUSAL}"]
    assert ledger.read_text() == content

    partial = _bea(tmp_path, *args, "--partial")
    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["message"] == "Added 1 of 2 transactions; 1 row was rejected."
    assert error["details"] == [f"Row 2, postings.1: {REFUSAL}"]
    assert error["result"]["written_rows"] == [0]
    assert "BTC" not in ledger.read_text()[len(content) :]


def test_bulk_swaps_are_each_given_the_lots_the_rows_before_leave(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(COINS, LATER_COINS))
    rows = tmp_path / "rows.json"
    legs = ("Assets:Exchange", "6 ETH {0.05 BTC}"), ("Assets:Exchange", "-0.3 BTC")
    dates = ["2025-06-01", "2025-06-02"]
    rows.write_text(json.dumps([_row(date, *legs) for date in dates]))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    details = json.loads(_bea(tmp_path, *args).stderr)["error"]["details"]
    assert [detail.split(":", 1)[0] for detail in details] == ["Row 1, postings.1", "Row 2, postings.1"]
    fixed = []
    for date, detail in zip(dates, details, strict=True):
        *priced, gains = [leg.replace("PRICE", "60000").replace("COST", "3000") for leg in _advised(detail)]
        fixed.append(_row(date, *[(leg.split(" ", 1)[0], leg.split(" ", 1)[1]) for leg in priced], (gains, None)))
    rows.write_text(json.dumps(fixed))
    written = _bea(tmp_path, *args)

    assert written.returncode == 0, written.stderr
    assert [lot for lot in _holdings(ledger)["Assets:Exchange"] if "BTC" in lot] == [f"0.4 BTC {LATER}"]
    assert _gains(ledger) == (Decimal("17000"), ["2025-01-10", "2025-01-10", "2025-02-10"])


def test_ask_tells_the_model_the_sale_form_and_writes_what_it_says(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    shown: list[str] = []
    results: list[str] = []

    def confirm(directive: str, _target: str, _warnings: list[str], _proposal: object) -> str:
        shown.append(directive)
        return "y"

    def reply(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        results[:] = [
            str(part.content) for message in messages for part in message.parts if isinstance(part, ToolReturnPart)
        ]
        if len(results) == 2:
            return ModelResponse(parts=[TextPart("done")])
        legs = SWAP
        if results:
            legs = [leg.replace("PRICE", "60000").replace("COST", "3000") for leg in _advised(results[0])]
        directive = _entry("2025-06-01", *legs, narration="Swap")
        return ModelResponse(parts=[ToolCallPart("write_directive", {"directive": directive})])

    agent = make_agent("model", base_url="http://127.0.0.1:9", api_key="test")
    deps = BqlDeps(file=ledger, write_permission=WritePermission(confirm_fn=confirm))
    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("I swapped 0.1 BTC for 2 ETH", deps=deps)

    assert f"Write rejected: {PAID} {COIN_TAIL} {HINT}" in results[0]
    assert results[1] == f"Added 1 directive(s) to {ledger}."
    assert len(shown) == 1, "a refused swap was put up for approval"
    assert f"0.4 BTC {LOT}" in _holdings(ledger)["Assets:Exchange"]
    assert _gains(ledger) == (Decimal("3000"), ["2025-01-10"])


IMPORTER = """\
from beancount.parser import parser


class Swaps:
    name = "swaps"

    def identify(self, filepath):
        return filepath.endswith("swap.txt")

    def account(self, filepath):
        return "Assets:Exchange"

    def extract(self, filepath, existing):
        return parser.parse_file(filepath)[0]


CONFIG = [Swaps()]
"""


def test_import_marks_the_swap_invalid(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "swap.txt").write_text(_entry("2025-06-01", *SWAP, narration="Swap"))
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "swap.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    runner = CliRunner()

    payload = json.loads(runner.invoke(app, args).stdout)

    [row] = (payload.get("data") or payload["error"]["result"])["rows"]
    assert row["status"] == "invalid"
    assert REFUSAL in row["reason"]
    assert runner.invoke(app, [*args, "--apply"]).exit_code == 1
    assert ledger.read_text() == content
