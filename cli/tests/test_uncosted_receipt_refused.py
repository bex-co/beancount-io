"""Units bought by a leg quoted in them, beside a lot held at cost, are refused with the purchase form (w1/706).

`0.1 BTC` beside `-6000.00 USD @@ 0.1 BTC` balances, and Beancount books the
BTC with no cost basis beside `0.5 BTC {30000.00 USD}`. It was written with exit
0 and no warning, and a `{}` sale of all 0.6 BTC was refused "Not enough lots".
Priced the usual way (`0.1 BTC @ 60000.00 USD`) it was refused already (w1/440).
The side that pays is w1/703 (`test_uncosted_payment_refused.py`).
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

from bea_engine.ledger import appending
from cli.ask.agent import BqlDeps, WritePermission, make_agent
from cli.main import app
from tests.test_uncosted_payment_refused import (
    COINS,
    EURO_COINS,
    EUROS,
    IMPORTER,
    LATER_COINS,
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
from tests.test_uncosted_sale_refused import ZERO_NET, _bea

ETH = _entry("2025-01-13", "Assets:Stock  2 ETH @ 2000.00 USD", "Assets:Cash  -4000.00 USD")
ETH_AT_COST = _entry("2025-01-13", "Assets:Stock  2 ETH {2000.00 USD}", "Assets:Cash  -4000.00 USD")
SAP = _entry("2025-01-13", "Assets:Stock  20 SAP @ 100.00 USD", "Assets:Cash  -2000.00 USD")
OTHER_COINS = _entry("2025-01-14", "Assets:Other  0.2 BTC {31000.00 USD}", "Assets:Cash  -6200.00 USD")
OTHER_PLAIN = _entry("2025-01-15", "Assets:Other  0.2 BTC", "Income:Staking  -0.2 BTC")

GOT = "Assets:Exchange 0.1 BTC"
CASH = "Assets:Cash -6000.00 USD @@ 0.1 BTC"
SWAP = ["Assets:Stock -2 ETH @ 0.05 BTC", GOT]
COSTED = "Assets:Exchange 0.1 BTC {60000.00 USD}"
PAID = "Assets:Cash -6000.00 USD"
TAIL = (
    "buys {got} that {account} holds at cost for {given} quoted in {got}, with neither a cost nor a price of its own, "
    "which Beancount books as {got} with no cost basis beside the lot: a sale at cost cannot reduce those units and no "
    "gain is booked on them."
)
COIN_TAIL = TAIL.format(got="BTC", account="Assets:Exchange", given="USD")
HINT = f"For a purchase, record the cost per unit: '{COSTED}'. Write what is quoted in BTC in USD instead: '{PAID}'."
REFUSAL = f"'{GOT}' {COIN_TAIL} {HINT}"
SAME_VALUE = "Give what is paid and what it buys the same total value in USD, which the lots held are costed in."


def _advised(message: str) -> list[str]:
    """Every posting the refusal says to write, the units bought first."""
    form = re.search(
        r"For a purchase, record the (?:cost per unit|total cost): (.*?)\. Write what is quoted in \S+ in \S+ instead: "
        r"(.*?')\.",
        message,
    )
    assert form is not None, message
    return re.findall(r"'([^']*)'", form[1] + form[2])


def _sell_all(ledger: Path, account: str = "Assets:Exchange", units: str = "0.6 BTC", price: str = "70000.00") -> None:
    number, currency = units.split()
    proceeds = format((Decimal(number) * Decimal(price)).quantize(Decimal("0.01")), "f")
    sale = [f"{account} -{number} {currency} {{}} @ {price} USD", f"Assets:Cash {proceeds} USD", "Income:Gains"]
    appending.answer(ledger, _entry("2025-07-01", *sale, narration="Sell"))


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize("booking", ["", ' "FIFO"', ' "AVERAGE"'], ids=["strict", "fifo", "average"])
def test_a_purchase_quoted_in_the_coin_received_is_refused_with_its_cost(
    tmp_path: Path, booking: str, json_output: bool
) -> None:
    content = _books(COINS, booking=booking)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, GOT, CASH, json_output=json_output)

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
    ("content", "postings", "values", "advised", "says", "kept", "left", "gain"),
    [
        # Every way to say what was paid in the lot's currency: the cost is worked out.
        (_books(COINS), [GOT, CASH], [], [COSTED, PAID], COIN_TAIL, [], "0.6 BTC", "21000"),
        (
            _books(COINS),
            ["Assets:Exchange", CASH],
            [],
            [COSTED, PAID],
            f"was given no amount, so Beancount filled in 0.1 BTC. That {COIN_TAIL}",
            [],
            "0.6 BTC",
            "21000",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.1 BTC", "Liabilities:Card -8000 USD @ 0.0000125 BTC"],
            [],
            ["Assets:Exchange 0.1 BTC {80000 USD}", "Liabilities:Card -8000 USD"],
            COIN_TAIL,
            [],
            "0.6 BTC",
            "19000",
        ),
        (
            _books(COINS, LATER_COINS, STAKED),
            [GOT, CASH],
            [],
            [COSTED, PAID],
            COIN_TAIL,
            [],
            "",
            "",
        ),
        # A price that repeats per unit is a total cost, in cents: whole dollars would not balance.
        (
            _books(COINS),
            ["Assets:Exchange 0.03 BTC", "Assets:Cash -1000.00 USD @@ 0.03 BTC"],
            [],
            ["Assets:Exchange 0.03 BTC {{1000.00 USD}}", "Assets:Cash -1000.00 USD"],
            "record the total cost",
            [],
            "0.53 BTC",
            "21100",
        ),
        (
            _books(COINS),
            ["Assets:Exchange", "Assets:Cash -1000 USD @@ 0.03 BTC"],
            [],
            ["Assets:Exchange 0.03 BTC {{1000.00 USD}}", "Assets:Cash -1000.00 USD"],
            "filled in 0.03 BTC. That buys BTC",
            [],
            "0.53 BTC",
            "21100",
        ),
        (
            _books(EUROS),
            ["Assets:Euros 1000.00 EUR", "Assets:Cash -1100.00 USD @@ 1000.00 EUR"],
            [],
            ["Assets:Euros 1000.00 EUR {1.10 USD}", "Assets:Cash -1100.00 USD"],
            TAIL.format(got="EUR", account="Assets:Euros", given="USD"),
            [],
            "3000.00 EUR",
            "400",
        ),
        # Paid with something else: the cost and its price are placeholders in the lot's currency.
        (
            _books(COINS, ETH),
            SWAP,
            ["60000", "3000"],
            ["Assets:Exchange 0.1 BTC {COST USD}", "Assets:Stock -2 ETH @ PRICE USD"],
            TAIL.format(got="BTC", account="Assets:Exchange", given="ETH"),
            [],
            "0.6 BTC",
            "21000",
        ),
        (
            _books(COINS, PLAIN_EUROS),
            [GOT, "Assets:Euros -1000.00 EUR @@ 0.1 BTC"],
            ["11000", "1.10"],
            ["Assets:Exchange 0.1 BTC {COST USD}", "Assets:Euros -1000.00 EUR @ PRICE USD"],
            TAIL.format(got="BTC", account="Assets:Exchange", given="EUR"),
            [],
            "0.6 BTC",
            "25900",
        ),
        (
            _books(COINS, ETH),
            [GOT, "Assets:Cash -3000.00 USD @@ 0.05 BTC", "Assets:Stock -1 ETH @ 0.05 BTC"],
            ["60000", "3000"],
            ["Assets:Exchange 0.1 BTC {COST USD}", "Assets:Cash -3000.00 USD", "Assets:Stock -1 ETH @ PRICE USD"],
            TAIL.format(got="BTC", account="Assets:Exchange", given="USD and ETH"),
            [],
            "0.6 BTC",
            "21000",
        ),
        # What the euros received also bought is costed in dollars too.
        (
            _books(EUROS, SAP),
            ["Assets:Stock -10 SAP @ 110.00 EUR", "Assets:Other 5 SOL {20.00 EUR}", "Assets:Euros 1000.00 EUR"],
            ["1.10", "121.00", "22.00"],
            [
                "Assets:Euros 1000.00 EUR {COST USD}",
                "Assets:Stock -10 SAP @ PRICE USD",
                "Assets:Other 5 SOL {COST USD}",
            ],
            TAIL.format(got="EUR", account="Assets:Euros", given="SAP and SOL"),
            [],
            "3000.00 EUR",
            "400",
        ),
        # A fee in dollars, quoted in the coin or left to the leg given no amount.
        (
            _books(COINS),
            ["Assets:Exchange 0.099 BTC", CASH, "Expenses:Fees 60.00 USD @@ 0.001 BTC"],
            [],
            ["Assets:Exchange 0.099 BTC {60000.00 USD}", PAID, "Expenses:Fees 60.00 USD"],
            COIN_TAIL,
            [],
            "0.599 BTC",
            "20990",
        ),
        (
            _books(COINS),
            [GOT, CASH, "Expenses:Fees 5.00 USD", "Assets:Cash"],
            [],
            [COSTED, PAID],
            "Keep the other postings, Assets:Cash with no amount among them.",
            ["Expenses:Fees 5.00 USD", "Assets:Cash"],
            "0.6 BTC",
            "21000",
        ),
        # Coins that pass through one account are judged where they end up.
        (
            _books(OTHER_COINS),
            [GOT, "Assets:Exchange -0.1 BTC", "Assets:Other 0.1 BTC", CASH],
            [],
            ["Assets:Other 0.1 BTC {60000.00 USD}", PAID],
            TAIL.format(got="BTC", account="Assets:Other", given="USD"),
            [],
            "0.3 BTC",
            "8800",
        ),
        # Two accounts share the price: at the same cost, in cents that sum to it, or priced where no cost is kept.
        (
            _books(COINS),
            ["Assets:Exchange 0.06 BTC", "Assets:Other 0.04 BTC", CASH],
            [],
            ["Assets:Exchange 0.06 BTC {60000.00 USD}", "Assets:Other 0.04 BTC {60000.00 USD}", PAID],
            COIN_TAIL,
            [],
            "0.56 BTC",
            "20600",
        ),
        (
            _books(COINS, OTHER_PLAIN),
            ["Assets:Exchange 0.01 BTC", "Assets:Other 0.02 BTC", "Assets:Cash -1000 USD @@ 0.03 BTC"],
            [],
            [
                "Assets:Exchange 0.01 BTC {{333.33 USD}}",
                "Assets:Other 0.02 BTC @@ 666.67 USD",
                "Assets:Cash -1000.00 USD",
            ],
            COIN_TAIL,
            [],
            "0.51 BTC",
            "20366.67",
        ),
        # Lots in two currencies: the one paid in is the cost's.
        (
            _books(EURO_COINS, COINS),
            [GOT, "Assets:Euros -5500.00 EUR @@ 0.1 BTC"],
            [],
            ["Assets:Exchange 0.1 BTC {55000.00 EUR}", "Assets:Euros -5500.00 EUR"],
            "",
            [],
            "",
            "",
        ),
        (
            _books(EURO_COINS, COINS, ETH),
            SWAP,
            ["60000", "3000"],
            ["Assets:Exchange 0.1 BTC {COST USD}", "Assets:Stock -2 ETH @ PRICE USD"],
            "",
            [],
            "",
            "",
        ),
    ],
    ids=[
        "total-price",
        "no-amount",
        "unit-price-on-a-card",
        "beside-units-with-no-cost",
        "repeating",
        "repeating-whole-dollars-and-no-amount",
        "euros",
        "swap",
        "paid-in-plain-euros",
        "paid-in-two-commodities",
        "bought-beside",
        "fee-quoted-in-the-coin",
        "fee-and-no-amount",
        "passing-through",
        "two-accounts",
        "two-accounts-repeating",
        "lots-in-two-currencies",
        "lots-in-two-currencies-neither-paid",
    ],
)
def test_each_refused_receipt_is_given_postings_that_write_and_sell(
    tmp_path: Path,
    content: str,
    postings: list[str],
    values: list[str],
    advised: list[str],
    says: str,
    kept: list[str],
    left: str,
    gain: str,
) -> None:
    ledger = _ledger(tmp_path, content.replace("Assets:Cash\n", "Assets:Cash\n2025-01-01 open Liabilities:Card\n", 1))
    before = _holdings(ledger)

    message = _refusal(ledger, *postings)

    assert _advised(message) == advised
    assert says in message
    assert (SAME_VALUE in message) == bool(values)
    legs = " | ".join(advised)
    for value in values:
        legs = re.sub(r"PRICE|COST", value, legs, count=1)
    _write(ledger, *legs.split(" | "), *kept)
    account = advised[0].split()[0]
    added = set(_holdings(ledger)[account]) - set(before[account])
    assert len(added) == 1 and "{" in added.pop(), "the units bought are no lot of their own"
    if left:
        _sell_all(ledger, account, left, "1.20" if "EUR" in left else "70000.00")
        assert _gains(ledger)[0] == Decimal(gain)
        assert account not in _holdings(ledger)


COVERED = _entry("2025-02-15", "Assets:Stock  2 ETH @ 0.05 BTC", "Assets:Exchange  -0.1 BTC")
SOLD = _entry("2025-02-15", "Assets:Exchange  -0.5 BTC {30000.00 USD} @ 30000.00 USD", "Assets:Cash  15000.00 USD")
SAP_IN_EUROS = _entry("2025-01-13", "Assets:Stock  20 SAP {100.00 EUR}", "Equity:Opening  -2000.00 EUR")
EURO_PURCHASE = ["Assets:Euros 1000.00 EUR", "Assets:Cash -1100.00 USD @@ 1000.00 EUR"]


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        # No lot of the coin in the account that takes it.
        (_books(ETH), [GOT, CASH]),
        (_books(ETH), ["Assets:Exchange", CASH]),
        (_books(ETH), SWAP),
        (_books(STAKED), [GOT, CASH]),
        (_books(STAKED), SWAP),
        (_books(COINS, SOLD), [GOT, CASH]),
        (_books(COINS), ["Assets:Other 0.1 BTC", CASH]),
        (_books(COINS), ["Expenses:Food 0.1 BTC", CASH]),
        (_books(), EURO_PURCHASE),
        (_books(PLAIN_EUROS), EURO_PURCHASE),
        (_books(PLAIN_EUROS, SAP), ["Assets:Stock -10 SAP @ 110.00 EUR", "Assets:Euros 1100.00 EUR"]),
        (_books(COINS, PLAIN_EUROS), ["Expenses:Food 20.00 EUR", "Assets:Cash -22.00 USD @@ 20.00 EUR"]),
        # No lot is matched, or a posting at cost could not match.
        (_books(COINS, booking=' "NONE"'), [GOT, CASH]),
        (_books(COINS, option='option "booking_method" "NONE"'), [GOT, CASH]),
        (_books(COINS, COVERED), [GOT, CASH]),
        (_books(COINS, COVERED), SWAP),
        (_books(SHORT), [GOT, CASH]),
        # Coins that only pass through, or that also move between accounts.
        (_books(COINS), [GOT, "Assets:Exchange -0.1 BTC", "Assets:Other 0.1 BTC", CASH]),
        (_books(COINS, OTHER_PLAIN), ["Assets:Exchange 0.2 BTC", "Assets:Other -0.1 BTC", CASH]),
        # A reward, a rebate or a fee in the coin itself.
        (_books(COINS), ["Assets:Exchange 0.01 BTC", "Income:Staking -0.01 BTC"]),
        (_books(COINS), ["Assets:Exchange 0.101 BTC", "Income:Staking -0.001 BTC", CASH]),
        (_books(COINS), ["Assets:Exchange 0.099 BTC", "Expenses:Fees 0.001 BTC", CASH]),
        (_books(COINS), [GOT, "Assets:Exchange -0.001 BTC", "Expenses:Fees 0.001 BTC", CASH]),
        # The cost is given already.
        (_books(COINS), [COSTED, PAID]),
        (_books(COINS), ["Assets:Exchange 0.03 BTC {{1000.00 USD}}", "Assets:Cash -1000.00 USD"]),
        (_books(COINS, ETH), [COSTED, "Assets:Stock -2 ETH @ 3000.00 USD"]),
        # A lot costed in the coin received is sold in it: no form in dollars could write it.
        (
            _books(EUROS, SAP_IN_EUROS),
            ["Assets:Stock -10 SAP {100.00 EUR} @ 110.00 EUR", "Assets:Euros 1100.00 EUR", "Income:Gains -100.00 EUR"],
        ),
        (_books(EUROS, SAP_IN_EUROS), ["Assets:Stock -10 SAP {100.00 EUR}", "Assets:Euros 1000.00 EUR"]),
    ],
    ids=[
        "no-lots",
        "no-lots-and-no-amount",
        "no-lots-swap",
        "held-with-no-cost",
        "held-with-no-cost-swap",
        "lots-sold",
        "lots-in-another-account",
        "expense-in-the-coin",
        "first-euros",
        "plain-euros",
        "stock-sold-for-plain-euros",
        "foreign-expense",
        "none-account-booking",
        "none-booking",
        "covering-an-uncosted-short",
        "undoing-a-swap",
        "covering-a-short-at-cost",
        "passing-through",
        "beside-a-move",
        "reward",
        "rebate",
        "fee-taken-out",
        "fee-in-its-own-leg",
        "cost-given",
        "total-cost-given",
        "swap-with-the-cost-given",
        "lot-costed-in-the-euros-received",
        "lot-costed-in-the-euros-received-at-cost",
    ],
)
def test_a_receipt_that_needs_no_cost_is_still_written(tmp_path: Path, content: str, postings: list[str]) -> None:
    ledger = _ledger(tmp_path, content)

    _write(ledger, *postings)

    assert '"Swap"' in ledger.read_text()


SELLS = (
    "Write rejected: Assets:Stock -2 ETH @ 0.05 BTC sells ETH that Assets:Stock holds at cost for a price alone, "
    "which Beancount books as a new ETH short beside the lot: the lot stays whole and no gain is booked. For a sale of "
    "shares held at cost, price it in its lot's currency: Assets:Stock holds ETH only at a cost in USD, and Beancount "
    "reduces a lot only at a price in its cost currency, not at one in BTC. Price the sale in USD, and the BTC "
    "proceeds at their USD rate, with a gains leg to balance."
)


@pytest.mark.parametrize(
    ("content", "postings", "says"),
    [
        (_books(COINS, ETH_AT_COST), SWAP, SELLS),
        (
            _books(COINS),
            ["Assets:Exchange 0.1 BTC @ 60000.00 USD", PAID],
            "Write rejected: Assets:Exchange 0.1 BTC @ 60000.00 USD buys BTC that Assets:Exchange holds at cost for a "
            "price alone, which Beancount books as BTC with no cost basis beside the lot: a sale at cost cannot reduce "
            "those units and no gain is booked on them. For a purchase, record the cost per unit: "
            "'Assets:Exchange 0.1 BTC {60000.00 USD}'.",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.2 BTC", CASH, "Income:Gains"],
            "Write rejected: Assets:Exchange 0.2 BTC buys BTC that Assets:Exchange holds at cost with neither a cost "
            "nor a price, and Beancount balanced it by filling Income:Gains, which was given no amount, with -0.1 BTC: "
            "the units have no cost basis beside the lot and a sale at cost cannot reduce them. For a purchase, record "
            "the cost per unit: 'Assets:Exchange 0.2 BTC {COST USD}'.",
        ),
    ],
    ids=["paid-with-a-lot", "priced", "filled"],
)
def test_other_refusals_keep_their_words(tmp_path: Path, content: str, postings: list[str], says: str) -> None:
    assert _refusal(_ledger(tmp_path, content), *postings) == says


def test_a_gains_leg_typed_beside_the_purchase_is_still_a_zero_net_one(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    legs = [("Assets:Exchange", "0.1 BTC"), ("Assets:Cash", "-6000.00 USD @@ 0.1 BTC")]
    rows.write_text(json.dumps([_row("2025-06-01", *legs, ("Income:Gains", None)), _row("2025-06-02", *legs)]))

    result = _add(ledger, GOT, CASH, "Income:Gains")
    bulk = _bea(tmp_path, "--json", "--file", str(ledger), "add", "transactions", "--from", str(rows))

    assert result.returncode == 2
    assert " ".join(result.stderr.split()).startswith(f"Error: {ZERO_NET}")
    bought, zero_net = json.loads(bulk.stderr)["error"]["details"]
    assert zero_net.startswith(f"Row 1: {ZERO_NET}")
    assert bought == f"Row 2, postings.0: {REFUSAL}"
    assert ledger.read_text() == content


def test_bulk_rows_are_refused_per_row_and_partial_writes_the_rest(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    fee = _row("2025-06-02", ("Expenses:Fees", "5 USD"), ("Assets:Cash", "-5 USD"))
    filled = _row("2025-06-03", ("Assets:Cash", "-6000.00 USD @@ 0.1 BTC"), ("Assets:Exchange", None))
    # Judged after the rows before it as they should have been written, so it is given both new lots.
    moved = _row("2025-06-04", ("Assets:Exchange", "-0.7 BTC"), ("Assets:Other", "0.7 BTC"))
    bought = _row("2025-06-01", ("Assets:Exchange", "0.1 BTC"), ("Assets:Cash", "-6000.00 USD @@ 0.1 BTC"))
    rows.write_text(json.dumps([fee, bought, filled, moved]))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    whole = _bea(tmp_path, *args)
    assert whole.returncode == 1, whole.stdout
    typed, unstated, transfer = json.loads(whole.stderr)["error"]["details"]
    assert typed == f"Row 2, postings.0: {REFUSAL}"
    assert unstated.startswith("Row 3, postings.1: Assets:Exchange was given no amount, so Beancount filled in 0.1 BTC")
    assert unstated.endswith(HINT)
    assert transfer.startswith("Row 4, postings.0: 'Assets:Exchange -0.7 BTC' moves BTC")
    for day in ("2025-06-01", "2025-06-03"):
        assert f"'Assets:Other 0.1 BTC {{60000.00 USD, {day}}}'" in transfer
    assert ledger.read_text() == content

    partial = _bea(tmp_path, *args, "--partial")
    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["message"] == "Added 1 of 4 transactions; 3 rows were rejected."
    assert error["result"]["written_rows"] == [0]
    assert "BTC" not in ledger.read_text()[len(content) :]


def test_ask_tells_the_model_the_purchase_form_and_writes_what_it_says(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(COINS))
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
        legs = _advised(results[0]) if results else [GOT, CASH]
        directive = _entry("2025-06-01", *legs, narration="Buy")
        return ModelResponse(parts=[ToolCallPart("write_directive", {"directive": directive})])

    agent = make_agent("model", base_url="http://127.0.0.1:9", api_key="test")
    deps = BqlDeps(file=ledger, write_permission=WritePermission(confirm_fn=confirm))
    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("I bought 0.1 BTC for 6000 dollars", deps=deps)

    assert f"Write rejected: {GOT} {COIN_TAIL} {HINT}" in results[0]
    assert results[1] == f"Added 1 directive(s) to {ledger}."
    assert len(shown) == 1, "a refused purchase was put up for approval"
    _sell_all(ledger)
    assert _gains(ledger) == (Decimal("21000"), ["2025-01-10", "2025-06-01"])


def test_import_marks_the_purchase_invalid(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "swap.txt").write_text(_entry("2025-06-01", GOT, CASH, narration="Buy"))
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "swap.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    runner = CliRunner()

    payload: dict[str, Any] = json.loads(runner.invoke(app, args).stdout)

    [row] = (payload.get("data") or payload["error"]["result"])["rows"]
    assert row["status"] == "invalid"
    assert REFUSAL in row["reason"]
    assert runner.invoke(app, [*args, "--apply"]).exit_code == 1
    assert ledger.read_text() == content
