"""A coin purchase whose fee posting is left without an amount is refused with postings that write (w1/710).

`0.099 BTC` and a blank `Expenses:Fees` beside `-6000.00 USD @@ 0.1 BTC` was told
to change one posting, to `0.099 BTC {60000.00 USD}`. Changed so, it states the
purchase twice, by its cost and by what the cash is quoted in, and Beancount fills
the blank posting with both sides of it: it was written with exit 0, and left
0.100 BTC and -5940.00 USD in the fee account.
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
from tests.test_uncosted_fee_in_coin_refused import COSTED, FEE_PAID, HINT, NET, _balances
from tests.test_uncosted_payment_refused import (
    COINS,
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
from tests.test_uncosted_receipt_refused import CASH, COIN_TAIL, ETH, GOT, OTHER_COINS, PAID, SAME_VALUE, _sell_all
from tests.test_uncosted_sale_refused import ZERO_NET, _bea

FEES = "Expenses:Fees"
GAINS = "Income:Gains"
WHOLE = f"{GOT} {{60000.00 USD}}"
TWICE = (
    "is quoted in {coin} that {account} already takes in at a cost in USD. That states the purchase twice, and "
    "Beancount balanced it by filling {blank}, which was given no amount, with both: {units}."
)
COIN_TWICE = TWICE.format(coin="BTC", account="Assets:Exchange", blank=FEES, units="0.1 BTC and -5940.00 USD")
DROP = f"Drop the BTC price from '{PAID}', which is already in USD (the price makes it weigh BTC)."
LEFT = "{account}, with no amount, then takes {left} USD."
NOTHING_LEFT = "Nothing is then left for {account}: leave it out."
NO_GAIN = (
    f"A purchase books no gain, and what {GAINS} takes here is a cost: for a fee, name an expense account such as "
    f"'{FEES}' instead."
)
TWICE_HINT = f"{DROP} {LEFT.format(account=FEES, left='60.00')}"
TWICE_REFUSAL = f"'{CASH}' {COIN_TWICE} {TWICE_HINT}"


def _lists(content: str, account: str, currencies: str) -> str:
    assert f"open {account}\n" in content
    return content.replace(f"open {account}\n", f"open {account} {currencies}\n")


def _says(result: Any, json_output: bool) -> str:
    """The message of a usage error, in either format."""
    assert result.returncode == 2, result.stdout + result.stderr
    if not json_output:
        return " ".join(result.stderr.split()).removeprefix("Error: ")
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "usage"
    return str(error["message"])


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize("booking", ["", ' "FIFO"', ' "AVERAGE"'], ids=["strict", "fifo", "average"])
def test_a_blank_fee_is_given_what_it_is_worth(tmp_path: Path, booking: str, json_output: bool) -> None:
    content = _books(COINS, booking=booking)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, NET, FEES, CASH, json_output=json_output)

    # The words of the same purchase with the fee stated, `Expenses:Fees 0.001 BTC` (w1/709).
    assert _says(result, json_output) == f"--posting 1 '{NET}' {COIN_TAIL} {HINT} Nothing was written."
    assert ledger.read_text() == content


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize(
    "content",
    [_books(COINS), _books(), _books(STAKED), _books(COINS, booking=' "FIFO"'), _books(COINS, booking=' "NONE"')],
    ids=["lots", "new-account", "held-with-no-cost", "fifo", "none"],
)
@pytest.mark.parametrize(
    ("bought", "says"),
    [
        (COSTED, TWICE_REFUSAL),
        (
            WHOLE,
            f"'{CASH}' {COIN_TWICE.replace('5940', '6000')} {DROP} {NOTHING_LEFT.format(account=FEES)}",
        ),
    ],
    ids=["fee", "nothing-left"],
)
def test_a_purchase_stated_twice_is_refused(
    tmp_path: Path, bought: str, says: str, content: str, json_output: bool
) -> None:
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, bought, FEES, CASH, json_output=json_output)

    assert _says(result, json_output) == f"--posting 3 {says} Nothing was written."
    assert ledger.read_text() == content


def test_both_pieces_of_advice_write_the_same_purchase(tmp_path: Path) -> None:
    (tmp_path / "stated").mkdir()
    (tmp_path / "blank").mkdir()
    stated, blank = (_ledger(tmp_path / name, _books(COINS)) for name in ("stated", "blank"))

    for ledger, postings in ((stated, [COSTED, FEE_PAID, PAID]), (blank, [COSTED, FEES, PAID])):
        result = _add(ledger, *postings)
        assert result.returncode == 0, result.stderr
        assert _balances(ledger) == {FEES: "60.00 USD", "Assets:Cash": "-6000.00 USD"}
        assert _holdings(ledger) == {
            "Assets:Exchange": ["0.099 BTC {60000.00 USD, 2025-06-01}", "0.5 BTC {30000.00 USD, 2025-01-10}"]
        }
        _sell_all(ledger, units="0.599 BTC")
        assert _gains(ledger) == (Decimal("20990"), ["2025-01-10", "2025-06-01"])
        assert _holdings(ledger) == {}


# Each entry, what the refusal says to do about it, the entry that makes of it, and what that books.
@pytest.mark.parametrize(
    ("content", "postings", "advice", "corrected", "balances", "left", "gain"),
    [
        # The coin has no cost: the blank posting's coin is stated as money.
        (
            _books(COINS),
            ["Assets:Exchange 0.0299 BTC", FEES, "Assets:Cash -1000.00 USD @@ 0.03 BTC"],
            "For a purchase, record the total cost: 'Assets:Exchange 0.0299 BTC {{996.67 USD}}'. Write the other "
            "postings in BTC, and what is quoted in it, in USD instead: 'Expenses:Fees 3.33 USD' and 'Assets:Cash "
            "-1000.00 USD'.",
            ["Assets:Exchange 0.0299 BTC {{996.67 USD}}", "Expenses:Fees 3.33 USD", "Assets:Cash -1000.00 USD"],
            {FEES: "3.33 USD", "Assets:Cash": "-1000.00 USD"},
            "0.5299 BTC",
            "21096.33",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.1023 BTC", FEES, "Assets:Cash -6271.93 USD @@ 0.1024 BTC"],
            "For a purchase, record the total cost: 'Assets:Exchange 0.1023 BTC {{6265.81 USD}}'. Write the other "
            "postings in BTC, and what is quoted in it, in USD instead: 'Expenses:Fees 6.12 USD' and 'Assets:Cash "
            "-6271.93 USD'.",
            ["Assets:Exchange 0.1023 BTC {{6265.81 USD}}", "Expenses:Fees 6.12 USD", "Assets:Cash -6271.93 USD"],
            {FEES: "6.12 USD", "Assets:Cash": "-6271.93 USD"},
            "0.6023 BTC",
            "20895.19",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.1005 BTC", "Income:Staking", CASH],
            "For a purchase, record the cost per unit: 'Assets:Exchange 0.1005 BTC {60000.00 USD}'. Write the other "
            f"postings in BTC, and what is quoted in it, in USD instead: 'Income:Staking -30.00 USD' and '{PAID}'.",
            ["Assets:Exchange 0.1005 BTC {60000.00 USD}", "Income:Staking -30.00 USD", PAID],
            {"Income:Staking": "-30.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.6005 BTC",
            "21005",
        ),
        (
            _books(COINS),
            [NET, GAINS, CASH],
            f"{HINT.replace(FEES, GAINS)} {NO_GAIN}",
            [COSTED, FEE_PAID, PAID],
            {FEES: "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        (
            _books(EUROS),
            ["Assets:Euros 990.00 EUR", FEES, "Assets:Cash -1100.00 USD @@ 1000.00 EUR"],
            "For a purchase, record the cost per unit: 'Assets:Euros 990.00 EUR {1.10 USD}'. Write the other postings "
            "in EUR, and what is quoted in it, in USD instead: 'Expenses:Fees 11.00 USD' and 'Assets:Cash -1100.00 "
            "USD'.",
            ["Assets:Euros 990.00 EUR {1.10 USD}", "Expenses:Fees 11.00 USD", "Assets:Cash -1100.00 USD"],
            {FEES: "11.00 USD", "Assets:Cash": "-1100.00 USD"},
            "2990.00 EUR",
            "399",
        ),
        # The rest of the coin went to an account of the user's: it takes a cost there too.
        (
            _books(COINS),
            ["Assets:Exchange 0.06 BTC", "Assets:Other", CASH],
            "For a purchase, record the cost per unit: 'Assets:Exchange 0.06 BTC {60000.00 USD}' and 'Assets:Other "
            f"0.04 BTC {{60000.00 USD}}'. Write what is quoted in BTC in USD instead: '{PAID}'.",
            ["Assets:Exchange 0.06 BTC {60000.00 USD}", "Assets:Other 0.04 BTC {60000.00 USD}", PAID],
            {"Assets:Cash": "-6000.00 USD"},
            "0.56 BTC",
            "20600",
        ),
        # The blank posting was left some dollars as well, so it stays blank and takes the coin's worth with them.
        (
            _books(COINS),
            [NET, FEES, CASH, "Assets:Cash -5.00 USD"],
            f"For a purchase, record the cost per unit: '{COSTED}'. Write what is quoted in BTC in USD instead: "
            f"'{PAID}'. Keep the other postings, Expenses:Fees with no amount among them.",
            [COSTED, FEES, PAID, "Assets:Cash -5.00 USD"],
            {FEES: "65.00 USD", "Assets:Cash": "-6005.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        # The coin has its cost: the cash drops its price.
        (
            _books(COINS),
            [COSTED, GAINS, CASH],
            f"{DROP} {LEFT.format(account=GAINS, left='60.00')} {NO_GAIN}",
            [COSTED, FEES, PAID],
            {FEES: "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.1005 BTC {60000.00 USD}", "Income:Staking", CASH],
            f"{DROP} {LEFT.format(account='Income:Staking', left='-30.00')}",
            ["Assets:Exchange 0.1005 BTC {60000.00 USD}", "Income:Staking", PAID],
            {"Income:Staking": "-30.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.6005 BTC",
            "21005",
        ),
        (
            _books(COINS),
            ["Assets:Exchange 0.0299 BTC {33333.33 USD}", FEES, "Assets:Cash -1000.00 USD @@ 0.03 BTC"],
            "Drop the BTC price from 'Assets:Cash -1000.00 USD', which is already in USD (the price makes it weigh "
            f"BTC). {LEFT.format(account=FEES, left='3.33')}",
            ["Assets:Exchange 0.0299 BTC {33333.33 USD}", FEES, "Assets:Cash -1000.00 USD"],
            {FEES: "3.33 USD", "Assets:Cash": "-1000.00 USD"},
            "0.5299 BTC",
            "21096.33",
        ),
        (
            _books(COINS),
            [COSTED, FEES, "Assets:Cash -4000.00 USD @@ 0.06666667 BTC", "Assets:Cash -2000.00 USD @@ 0.03333333 BTC"],
            "Drop the BTC price from 'Assets:Cash -4000.00 USD' and 'Assets:Cash -2000.00 USD', which are already in "
            f"USD (the price makes them weigh BTC). {LEFT.format(account=FEES, left='60.00')}",
            [COSTED, FEES, "Assets:Cash -4000.00 USD", "Assets:Cash -2000.00 USD"],
            {FEES: "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        # Half of it was paid from an account left blank.
        (
            _books(COINS),
            [WHOLE, "Equity:Opening", "Assets:Cash -3000.00 USD @@ 0.05 BTC"],
            "Drop the BTC price from 'Assets:Cash -3000.00 USD', which is already in USD (the price makes it weigh "
            f"BTC). {LEFT.format(account='Equity:Opening', left='-3000.00')}",
            [WHOLE, "Equity:Opening", "Assets:Cash -3000.00 USD"],
            {"Equity:Opening": "-3000.00 USD", "Assets:Cash": "-3000.00 USD"},
            "0.6 BTC",
            "21000",
        ),
        # The fee is stated, in the coin, and the blank posting is a gains leg typed by habit.
        (
            _books(COINS),
            [COSTED, "Expenses:Fees 0.001 BTC", CASH, GAINS],
            "Write the other postings in BTC, and what is quoted in it, in USD instead: "
            f"'{FEE_PAID}' and '{PAID}'. {NOTHING_LEFT.format(account=GAINS)}",
            [COSTED, FEE_PAID, PAID],
            {FEES: "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        # Part of the coin has no cost yet.
        (
            _books(COINS),
            ["Assets:Exchange 0.05 BTC {60000.00 USD}", "Assets:Exchange 0.049 BTC", FEES, CASH],
            "For a purchase, record the cost per unit: 'Assets:Exchange 0.049 BTC {60000.00 USD}'. Write what is "
            f"quoted in BTC in USD instead: '{PAID}'. {LEFT.format(account=FEES, left='60.00')}",
            ["Assets:Exchange 0.05 BTC {60000.00 USD}", "Assets:Exchange 0.049 BTC {60000.00 USD}", FEES, PAID],
            {FEES: "60.00 USD", "Assets:Cash": "-6000.00 USD"},
            "0.599 BTC",
            "20990",
        ),
        (
            _books(EUROS),
            ["Assets:Euros 990.00 EUR {1.10 USD}", FEES, "Assets:Cash -1100.00 USD @@ 1000.00 EUR"],
            "Drop the EUR price from 'Assets:Cash -1100.00 USD', which is already in USD (the price makes it weigh "
            f"EUR). {LEFT.format(account=FEES, left='11.00')}",
            ["Assets:Euros 990.00 EUR {1.10 USD}", FEES, "Assets:Cash -1100.00 USD"],
            {FEES: "11.00 USD", "Assets:Cash": "-1100.00 USD"},
            "2990.00 EUR",
            "399",
        ),
    ],
    ids=[
        "repeating",
        "fee-between-cents",
        "rebate",
        "gains-by-habit",
        "euros",
        "rest-in-another-account",
        "dollar-fee-too",
        "twice-gains-by-habit",
        "twice-rebate",
        "twice-repeating",
        "twice-two-payments",
        "twice-half-paid",
        "twice-fee-in-coin-and-gains",
        "twice-part-with-no-cost",
        "twice-euros",
    ],
)
def test_the_advice_writes_and_the_whole_balance_sells(
    tmp_path: Path,
    content: str,
    postings: list[str],
    advice: str,
    corrected: list[str],
    balances: dict[str, str],
    left: str,
    gain: str,
) -> None:
    ledger = _ledger(tmp_path, content)

    message = _refusal(ledger, *postings)

    assert re.split(r"no gain is booked on them\. |with both: .*? USD\. ", message)[1] == advice
    _write(ledger, *corrected)
    assert _balances(ledger) == balances
    account = corrected[0].split()[0]
    _sell_all(ledger, account, left, "1.20" if "EUR" in left else "70000.00")
    assert abs(_gains(ledger)[0] - Decimal(gain)) < Decimal("0.01")  # The report rounds a basis to the cent.
    assert account not in _holdings(ledger)


@pytest.mark.parametrize(
    ("bought", "blank", "amount", "corrected"),
    [
        (NET, FEES, "0.001 BTC", [COSTED, FEE_PAID, PAID]),
        (
            "Assets:Exchange 0.1005 BTC",
            "Income:Staking",
            "-0.0005 BTC",
            ["Assets:Exchange 0.1005 BTC {60000.00 USD}", "Income:Staking -30.00 USD", PAID],
        ),
        # Twice what the cash paid for: the rest came as income.
        (
            "Assets:Exchange 0.2 BTC",
            GAINS,
            "-0.1 BTC",
            ["Assets:Exchange 0.2 BTC {60000.00 USD}", f"{GAINS} -6000.00 USD", PAID],
        ),
    ],
    ids=["fee", "rebate", "half-unpaid"],
)
def test_a_blank_posting_is_told_what_the_stated_one_is(
    tmp_path: Path, bought: str, blank: str, amount: str, corrected: list[str]
) -> None:
    ledger = _ledger(tmp_path, _books(COINS))

    message = _refusal(ledger, bought, blank, CASH)

    assert message == _refusal(ledger, bought, f"{blank} {amount}", CASH)
    assert re.findall(r"'([^']*)'", message) == corrected
    _write(ledger, *corrected)
    account, number, currency = corrected[1].split()
    assert _balances(ledger) == {account: f"{number} {currency}", "Assets:Cash": "-6000.00 USD"}


def test_a_purchase_paid_with_a_second_coin_gets_placeholders(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(COINS, ETH))

    message = _refusal(ledger, NET, FEES, "Assets:Stock -2 ETH @ 0.05 BTC")

    assert message.endswith(
        "For a purchase, record the cost per unit: 'Assets:Exchange 0.099 BTC {COST USD}'. Write the other postings in "
        "BTC, and what is quoted in it, in USD instead: 'Expenses:Fees VALUE USD' and 'Assets:Stock -2 ETH @ PRICE "
        f"USD'. {SAME_VALUE}"
    )
    _write(ledger, COSTED, FEE_PAID, "Assets:Stock -2 ETH @ 3000.00 USD")
    assert _balances(ledger) == {FEES: "60.00 USD"}


@pytest.mark.parametrize(
    ("content", "postings", "books"),
    [
        # A posting given no amount takes two currencies, and nothing is stated twice.
        (
            _books(),
            [WHOLE, "Assets:Euros 200.00 EUR", "Equity:Opening"],
            {"Equity:Opening": "-6000.00 USD, -200.00 EUR"},
        ),
        (
            _books(PLAIN_EUROS),
            ["Expenses:Food 100.00 EUR", "Expenses:Fees 40.00 USD", "Assets:Cash"],
            {"Expenses:Food": "100.00 EUR", FEES: "40.00 USD", "Assets:Cash": "-40.00 USD, -100.00 EUR"},
        ),
        (
            _books(PLAIN_EUROS),
            ["Expenses:Food 100.00 EUR", "Expenses:Food 5000 JPY", "Expenses:Fees 40.00 USD", "Equity:Opening"],
            {"Expenses:Food": "100.00 EUR, 5000 JPY", FEES: "40.00 USD"},
        ),
        (
            _books(PLAIN_EUROS),
            ["Expenses:Food 18.00 EUR", "Expenses:Food 3.00 USD", "Assets:Cash -22.50 USD @@ 20.00 EUR", FEES],
            {FEES: "-3.00 USD, 2.00 EUR"},
        ),
        # An exchange account's trading postings, and one that settles two deals.
        (_books(), [PAID, GOT, "Equity:Opening"], {"Equity:Opening": "6000.00 USD, -0.1 BTC"}),
        (
            _books(),
            [WHOLE, "Assets:Cash -5995.00 USD", "Assets:Cash -3000.00 USD @@ 0.05 BTC", "Assets:Other"],
            {"Assets:Cash": "-8995.00 USD"},
        ),
        # A sale's gains leg, also with a fee and over two lots.
        (
            _books(COINS),
            ["Assets:Exchange -0.1 BTC {} @ 70000.00 USD", "Assets:Cash 7000.00 USD", GAINS],
            {GAINS: "-4000.00 USD"},
        ),
        (
            _books(COINS, LATER_COINS, booking=' "FIFO"'),
            [
                "Assets:Exchange -0.6 BTC {} @ 70000.00 USD",
                "Assets:Cash 41995.00 USD",
                "Expenses:Fees 5.00 USD",
                GAINS,
            ],
            {GAINS: "-23000.00 USD", FEES: "5.00 USD"},
        ),
        # Cash priced on purpose, with no cost on the coin and no lot beside it.
        (_books(), [GOT, CASH], {"Assets:Cash": "-6000.00 USD"}),
        (_books(), [NET, FEES, CASH], {FEES: "0.001 BTC"}),
        (_books(STAKED), [NET, FEES, CASH], {FEES: "0.001 BTC"}),
        (_books(COINS), ["Assets:Other 0.099 BTC", FEES, CASH], {FEES: "0.001 BTC"}),
        (_books(COINS, booking=' "NONE"'), [NET, FEES, CASH], {FEES: "0.001 BTC"}),
        (_books(SHORT), [NET, FEES, CASH], {FEES: "0.001 BTC"}),
        # A second coin quoted in the first, which is bought at a cost.
        (
            _books(),
            [WHOLE, "Assets:Stock 2 ETH @ 0.05 BTC", "Assets:Cash"],
            {"Assets:Cash": "-6000.00 USD, -0.10 BTC"},
        ),
        # The purchase stated once, with the fee or the cash left blank.
        (_books(COINS), [COSTED, FEES, PAID], {FEES: "60.00 USD"}),
        (_books(COINS), [COSTED, FEE_PAID, "Assets:Cash"], {"Assets:Cash": "-6000.00 USD"}),
        (_books(COINS), [WHOLE, "Assets:Cash"], {"Assets:Cash": "-6000.00 USD"}),
    ],
    ids=[
        "opening-balance",
        "trip",
        "expense-report",
        "euros-spent",
        "trading",
        "two-deals",
        "sale",
        "fifo-sale-with-a-fee",
        "deliberate-price",
        "deliberate-price-with-a-fee",
        "held-with-no-cost",
        "lots-in-another-account",
        "none-booking",
        "covering-a-short",
        "second-coin",
        "fee-blank",
        "cash-blank-with-a-fee",
        "cash-blank",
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


@pytest.mark.parametrize("bought", [COSTED, WHOLE], ids=["fee", "nothing-left"])
def test_a_fee_account_in_dollars_only_keeps_its_words(tmp_path: Path, bought: str) -> None:
    content = _lists(_books(COINS), FEES, "USD")
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, bought, FEES, CASH)

    assert result.returncode == 1, result.stdout
    assert (
        "Expenses:Fees was given no amount, so Beancount filled in BTC from the other legs. If it was charged in USD, "
        f"drop the BTC price from '{PAID}', which is already in USD (the price makes it weigh BTC); if the amount was "
        "in BTC, write 'Assets:Cash NUMBER BTC @ RATE USD'."
    ) in " ".join(result.stderr.split())
    assert ledger.read_text() == content


def test_a_gains_leg_left_nothing_is_still_a_zero_net_one(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, GOT, CASH, GAINS)

    assert result.returncode == 2
    assert " ".join(result.stderr.split()).startswith(f"Error: {ZERO_NET}")
    assert ledger.read_text() == content


def test_bulk_rows_are_refused_per_row_and_partial_writes_the_rest(tmp_path: Path) -> None:
    content = _books(COINS, OTHER_COINS)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    cash = ("Assets:Cash", "-6000.00 USD @@ 0.1 BTC")
    coin, fee = ("Assets:Exchange", "0.099 BTC"), (FEES, None)
    costed = ("Assets:Exchange", "0.099 BTC {60000.00 USD}")
    written = [
        _row("2025-06-01", ("Expenses:Food", "20.00 EUR"), (FEES, "5.00 USD"), ("Assets:Cash", None)),
        _row("2025-06-02", coin, fee, cash),
        _row("2025-06-03", costed, fee, cash),
        _row("2025-06-04", fee, ("Assets:Cash", "-6000.00 USD"), costed),
    ]
    rows.write_text(json.dumps(written))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    whole = _bea(tmp_path, *args)

    assert whole.returncode == 1, whole.stdout
    assert json.loads(whole.stderr)["error"]["details"] == [
        f"Row 2, postings.0: '{NET}' {COIN_TAIL} {HINT}",
        f"Row 3, postings.2: {TWICE_REFUSAL}",
    ]
    assert ledger.read_text() == content

    partial = _bea(tmp_path, *args, "--partial")

    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["message"] == "Added 2 of 4 transactions; 2 rows were rejected."
    assert error["result"]["written_rows"] == [0, 3]
    assert "@@" not in ledger.read_text()[len(content) :]
    assert _balances(ledger)[FEES] == "65.00 USD"


@pytest.mark.parametrize(
    ("bought", "says"),
    # An import writes the total price as one per unit, so the leg it names differs from the one typed.
    [(NET, f"'{NET}' {COIN_TAIL} {HINT}"), (COSTED, f"{COIN_TWICE} {TWICE_HINT}")],
    ids=["no-cost", "twice"],
)
def test_import_marks_the_purchase_invalid(tmp_path: Path, bought: str, says: str) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "swap.txt").write_text(_entry("2025-06-01", bought, FEES, CASH, narration="Buy"))
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "swap.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    runner = CliRunner()

    payload: dict[str, Any] = json.loads(runner.invoke(app, args).stdout)

    [row] = (payload.get("data") or payload["error"]["result"])["rows"]
    assert row["status"] == "invalid"
    assert says in row["reason"]
    assert runner.invoke(app, [*args, "--apply"]).exit_code == 1
    assert ledger.read_text() == content
