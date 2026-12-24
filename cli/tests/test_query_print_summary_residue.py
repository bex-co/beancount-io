"""An export's summarizing entries state no quotient's residue (w1/723).

`90.00 EUR @@ 100.00 USD` books the leg left blank beside it at
`-99.99999999999999999999999999 USD`. The opening entry that sums it held
`2900.000000000000000000000000 USD`, which the new year's file then stated, so
every report of that file printed USD to 24 decimals.
"""

from __future__ import annotations

import datetime
import json
import re
import subprocess
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core import data, inventory
from beancount.ops import summarize

from bea_engine import query
from bea_engine.report import written_precision
from tests.test_price_export_plugin_siblings import _bea

OPENS = """option "operating_currency" "USD"
2025-01-01 open Assets:Bank
2025-01-01 open Assets:Broker
2025-01-01 open Assets:Wallet
2025-01-01 open Liabilities:Card
2025-01-01 open Income:Salary
2025-01-01 open Income:Gains
2025-01-01 open Expenses:Food
2025-01-01 open Equity:Start
"""
SALARY = """2025-01-31 * "Salary"
  Assets:Bank  3000.00 USD
  Income:Salary
"""
FOOD = """2026-01-15 * "Food"
  Expenses:Food  40.00 USD
  Assets:Bank
"""
EUROS = """2025-12-01 * "Euros for the trip"
  Assets:Bank  90.00 EUR @@ 100.00 USD
  Assets:Bank
"""
LOT = """2025-06-01 * "Buy"
  Assets:Broker  3 HOOL {{100.00 USD}}
  Assets:Bank
"""
#: Whole yen have no tolerance: 7 at 10000 books a cost whose product is even, 3 at 10000 one whose product is not.
YEN = """2025-01-31 * "Salary"
  Assets:Bank  300000 JPY
  Income:Salary
2025-06-01 * "Buy"
  Assets:Broker  3 FUND {{10000 JPY}}
  Assets:Bank
2025-06-02 * "Buy"
  Assets:Broker  7 FUND {{10000 JPY}}
  Assets:Bank
2025-06-03 * "Exchange"
  Assets:Wallet  90 PTS @@ 10000 JPY
  Assets:Bank
"""
#: Swaps whose totals have eighteen decimals, a coin's last decimal earned, moved by a blank leg and padded.
#: The reports print two decimals, which is not what the coins have.
COINS = """option "display_precision" "ETH:0.01"
option "display_precision" "LTC:0.01"
option "display_precision" "SOL:0.01"
option "display_precision" "DOT:0.01"
2025-02-01 * "Coins"
  Assets:Wallet  1.000000000000000001 ETH
  Assets:Wallet  0.00000001 BTC
  Equity:Start
2025-02-02 * "Swap"
  Assets:Bank  900.00 USDC @@ 0.523456789012345678 ETH
  Assets:Wallet
2025-02-03 * "Move"
  Assets:Wallet  -1000000000.000000000000000001 SHIB
  Assets:Bank
2025-02-04 * "Swap"
  Assets:Bank  7 PTS @@ 3.000000000000000001 LTC
  Assets:Wallet
2025-02-05 * "Swap"
  Assets:Bank  8 PTS @@ 1000000000.000000000000000001 DOGE
  Assets:Wallet
2025-02-06 * "Staking"
  Assets:Bank  2.000000000000000001 SOL
  Income:Salary
2025-02-07 * "More staking"
  Liabilities:Card  4.999999999999999999 DOT
  Income:Salary
2025-02-08 pad Liabilities:Card Equity:Start
2025-02-08 pad Assets:Broker Equity:Start
2025-02-09 balance Liabilities:Card  5 DOT
2025-02-09 balance Assets:Broker  5.000000000000000001 ATOM
2025-02-10 * "Many coins"
  Assets:Wallet  1234567.000000000000000001 AVAX
  Equity:Start
2025-02-11 * "Swap"
  Assets:Bank  7 PTS @@ 3.000000000000000001 AVAX
  Assets:Wallet
"""
NEW_YEAR = "PRINT FROM OPEN ON 2026-01-01"
OLD_YEAR = "PRINT FROM CLOSE ON 2026-01-01 CLEAR"
START = datetime.date(2026, 1, 1)


def _export(folder: Path, ledger: str, bql: str = NEW_YEAR, **options: Any) -> str:
    source = folder / "main.bean"
    source.write_text(ledger)
    return str(query.text_answer(source, bql, **options)["text"])


def _legs(text: str) -> list[str]:
    """The legs of the summarizing entries, single-spaced."""
    legs, made_up = [], False
    for line in text.splitlines():
        if line[:1].isdigit():
            made_up = line.split()[1] in {"S", "T", "C"}
        elif made_up and line.strip():
            legs.append(" ".join(line.split()))
    return legs


def _reload(folder: Path, text: str) -> tuple[Any, Any]:
    (folder / "2026.bean").write_text(text)
    entries, errors, options = loader.load_file(str(folder / "2026.bean"))
    assert [error.message for error in errors] == []
    return entries, options


def _held(entries: Any, before: datetime.date = datetime.date.max) -> dict[tuple[str, str], Decimal]:
    """Each account's units per currency, to the coin's last decimal."""
    held: dict[str, Any] = {}
    for entry in entries:
        if isinstance(entry, data.Transaction) and entry.date < before:
            for posting in entry.postings:
                held.setdefault(posting.account, inventory.Inventory()).add_position(posting)
    units = {
        (account, currency): total.get_currency_units(currency).number.quantize(Decimal("1E-18"))
        for account, total in held.items()
        for currency in total.currencies()
    }
    return {key: number for key, number in units.items() if number}


def test_the_new_years_file_states_the_balance_its_reports_print(tmp_path: Path) -> None:
    """The note's repro, through `bea` and stock `bean-check`."""
    source, new = tmp_path / "main.bean", tmp_path / "2026.bean"
    source.write_text(OPENS + SALARY + EUROS + FOOD)

    exported = _bea(tmp_path, "-f", str(source), "query", NEW_YEAR, "-o", str(new))

    assert (exported.returncode, exported.stdout, exported.stderr) == (0, "", "")
    assert _legs(new.read_text()) == [
        "Assets:Bank 2900.00 USD",
        "Equity:Opening-Balances -2900.00 USD",
        "Assets:Bank 90.00 EUR",
        "Equity:Opening-Balances -90.00 EUR",
        "Equity:Conversions:Previous -90.00 EUR",
        "Equity:Opening-Balances 90.00 EUR",
        "Equity:Conversions:Previous 100.00 USD",
        "Equity:Opening-Balances -100.00 USD",
        "Equity:Earnings:Previous -3000.00 USD",
        "Equity:Opening-Balances 3000.00 USD",
    ]
    check = _bea(tmp_path, "-f", str(new), "check")
    assert check.returncode == 0, check.stderr
    stock = subprocess.run([sys.executable, "-m", "beancount.scripts.check", str(new)], capture_output=True, text=True)
    assert (stock.returncode, stock.stderr) == (0, "")
    sheet = _bea(tmp_path, "-f", str(new), "report", "balance-sheet").stdout
    assert "90.00 EUR  2,860.00 USD" in sheet
    assert not re.search(r"\.\d{3}", sheet)


@pytest.mark.parametrize(
    ("ledger", "legs"),
    [
        (EUROS.replace("  Assets:Bank\n", "  Assets:Bank  -100.00 USD\n"), ["Assets:Bank 2900.00 USD"]),
        # 90 at 1.11 is 99.9000 exactly.
        (
            EUROS.replace("@@ 100.00", "@ 1.11"),
            ["Assets:Bank 2900.1000 USD", "Equity:Conversions:Previous 99.9000 USD"],
        ),
        (
            """option "display_precision" "LTC:0.01"
2025-02-01 * "Shares and coins"
  Assets:Broker  12.3456789 HOOL {17.12345678 USD}
  Assets:Wallet  1.000000000000000001 ETH
  Assets:Wallet  100.000000000000000000 LTC
  Assets:Wallet  0.00000001 BTC
  Assets:Wallet  1234567890.123456789012345678 SHIB
  Equity:Start
2025-02-02 * "A coin's last decimal at 2000 USD a coin"
  Assets:Broker  1.000000000000000001 WETH {2000 USD}
  Assets:Bank  -2000.00 USD
""",
            [
                "Assets:Broker 12.3456789 HOOL {17.12345678 USD, 2025-02-01}",
                "Equity:Opening-Balances -211.400699063907942 USD",
                "Equity:Opening-Balances -2000.000000000000002000 USD",
                "Assets:Wallet 1.000000000000000001 ETH",
                "Assets:Wallet 100.000000000000000000 LTC",
                "Assets:Wallet 0.00000001 BTC",
                "Assets:Wallet 1234567890.123456789012345678 SHIB",
            ],
        ),
    ],
    ids=["stated", "rate", "shares-and-coins"],
)
@pytest.mark.parametrize("bql", [NEW_YEAR, OLD_YEAR])
def test_an_amount_with_no_residue_prints_digit_for_digit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, ledger: str, legs: list[str], bql: str
) -> None:
    text = _export(tmp_path, OPENS + SALARY + ledger + FOOD, bql)

    if bql == NEW_YEAR:
        assert set(legs) <= set(_legs(text))
    monkeypatch.setattr(query, "_with_settled_summary", lambda rows, *_: rows)
    assert text == _export(tmp_path, OPENS + SALARY + ledger + FOOD, bql)


def test_a_lot_keeps_its_cost_and_can_be_sold_in_the_new_file(tmp_path: Path) -> None:
    text = _export(tmp_path, OPENS + SALARY + LOT + FOOD)

    legs = _legs(text)
    assert "Assets:Broker 3 HOOL {33.33333333333333333333333333 USD, 2025-06-01}" in legs
    assert legs[legs.index("Assets:Broker 3 HOOL {33.33333333333333333333333333 USD, 2025-06-01}") + 1] == (
        "Equity:Opening-Balances -100.00 USD"
    )
    sale = '2026-02-01 * "Sell"\n  Assets:Broker  -3 HOOL {33.33333333333333333333333333 USD} @ 40.00 USD\n'
    entries, options = _reload(tmp_path, text + sale + "  Assets:Bank  120.00 USD\n  Income:Gains  -20.00 USD\n")
    assert ("Assets:Broker", "HOOL") not in _held(entries)
    assert written_precision(entries, options)["USD"] == 2


def test_a_lot_sold_in_part_keeps_the_quotient_that_does_not_come_out_even(tmp_path: Path) -> None:
    sale = '2025-07-01 * "Sell"\n  Assets:Broker  -1 HOOL {} @ 40.00 USD\n  Assets:Bank  40.00 USD\n  Income:Gains\n'

    legs = _legs(_export(tmp_path, OPENS + SALARY + LOT + sale))

    assert "Assets:Bank 2940.00 USD" in legs
    assert "Equity:Opening-Balances -66.66666666666666666666666666 USD" in legs


def test_a_padding_keeps_the_digits_of_the_balance_it_makes_up_for(tmp_path: Path) -> None:
    """A coin's last decimal at 65720 USD a coin is `0.00000000000006572 USD`, before the residue of the lot."""
    ledger = """2025-07-01 * "Coin"
  Assets:Broker  1.000000000000000001 WETH @ 65720 USD
  Assets:Bank
2025-08-01 pad Assets:Bank Equity:Start
2025-08-02 balance Assets:Bank  500.00 USD
"""

    legs = _legs(_export(tmp_path, OPENS + SALARY + LOT + ledger))

    assert "Equity:Start -63320.00000000000006572 USD" in legs


def test_a_tiny_quotient_is_not_a_residue(tmp_path: Path) -> None:
    """A third of `0.000000000001 USD` starts with twelve zeros and has 28 digits of its own."""
    lot = LOT.replace("100.00", "0.000000000001")
    sale = '2025-07-01 * "Sell"\n  Assets:Broker  -1 HOOL {}\n  Assets:Wallet\n'

    legs = _legs(_export(tmp_path, OPENS + SALARY + lot + sale))

    assert "Assets:Wallet 0.0000000000003333333333333333333333333333 USD" in legs


def test_whole_yen_beside_a_lot_sold_in_part_keep_their_digits(tmp_path: Path) -> None:
    """That lot's last digit is the entry's tolerance, to which Beancount cannot round an open leg of 76998 JPY."""
    lots = """2025-06-01 * "Buy"
  Assets:Broker  9 FUND {{5440 JPY}}
  Assets:Bank
2025-06-02 * "Sell"
  Assets:Broker  -8 FUND {} @ 600 JPY
  Assets:Bank  4800 JPY
  Income:Gains
2025-06-03 * "Buy"
  Assets:Broker  7 FUND {{76998 JPY}}
  Assets:Bank
"""

    text = _export(tmp_path, OPENS + lots)

    legs = _legs(text)
    assert "Equity:Opening-Balances -604.4444444444444444444444444 JPY" in legs
    assert "Equity:Opening-Balances -76998.00000000000000000000003 JPY" in legs
    assert "Assets:Bank -77638 JPY" in legs
    _reload(tmp_path, text)


def test_a_gain_with_fewer_digits_than_a_quotient_holds_its_residue_too(tmp_path: Path) -> None:
    """In whole dollars, 105 less 99.99999999999999999999999999 books a 27-digit gain."""
    lot = LOT.replace("100.00", "100")
    sale = '2025-07-01 * "Sell"\n  Assets:Broker  -3 HOOL {} @ 35 USD\n  Assets:Bank  105 USD\n  Income:Gains\n'

    text = _export(tmp_path, OPENS + SALARY.replace("3000.00", "3000") + lot + sale)

    assert _legs(text) == [
        "Assets:Bank 3005 USD",
        "Equity:Opening-Balances -3005 USD",
        "Equity:Earnings:Previous -3005 USD",
        "Equity:Opening-Balances 3005 USD",
    ]


def test_an_entry_of_the_new_year_adds_no_digits_to_the_opening_balance(tmp_path: Path) -> None:
    dust = '2026-01-20 * "Dust"\n  Expenses:Food  0.000000000000000123 ETH @ 2000.12345678 USD\n  Assets:Bank\n'

    assert "Assets:Bank 2900.00 USD" in _legs(_export(tmp_path, OPENS + SALARY + EUROS + dust))


def test_whole_yen_balance_with_one_leg_left_open(tmp_path: Path) -> None:
    """`-10000 JPY` beside a lot of 9999.99… has no tolerance, so booking infers that leg."""
    text = _export(tmp_path, OPENS + YEN)

    legs = _legs(text)
    assert "Assets:Bank 270000 JPY" in legs
    assert "Equity:Conversions:Previous 10000 JPY" in legs
    # The even lot first: the open leg is inferred from the sum of all the others.
    assert legs[legs.index("Assets:Broker 7 FUND {1428.571428571428571428571429 JPY, 2025-06-02}") :][:4] == [
        "Assets:Broker 7 FUND {1428.571428571428571428571429 JPY, 2025-06-02}",
        "Equity:Opening-Balances -10000 JPY",
        "Assets:Broker 3 FUND {3333.333333333333333333333333 JPY, 2025-06-01}",
        "Equity:Opening-Balances JPY",
    ]
    entries, options = _reload(tmp_path, text)
    assert written_precision(entries, options)["JPY"] == 0


def test_a_balance_that_is_all_residue_gets_no_entry(tmp_path: Path) -> None:
    """The lot paid for with a stated 100.00 USD and one that emptied the card."""
    stated = LOT.replace("  Assets:Bank\n", "  Assets:Bank  -100.00 USD\n")
    emptied = LOT.replace("Assets:Bank", "Liabilities:Card").replace("06-01", "06-02")
    paid = '2025-05-01 * "Paid"\n  Liabilities:Card  100.00 USD\n  Assets:Bank\n'

    text = _export(tmp_path, OPENS + SALARY + paid + stated + emptied)

    assert "Equity:Conversions" not in text
    assert "Opening balance for 'Liabilities:Card'" not in text
    assert "2025-01-01 open Liabilities:Card" in text
    entries, _ = _reload(tmp_path, text)
    assert _held(entries)["Assets:Bank", "USD"] == 2800


def test_a_coins_last_decimal_survives_the_residue_past_it(tmp_path: Path) -> None:
    text = _export(tmp_path, OPENS + COINS)

    legs = _legs(text)
    for leg in (
        "Assets:Wallet 0.476543210987654323 ETH",
        "Assets:Wallet 0.00000001 BTC",
        "Assets:Bank 1000000000.000000000000000001 SHIB",
        "Assets:Wallet -1000000000.000000000000000001 SHIB",
        "Assets:Wallet -3.000000000000000001 LTC",
        "Assets:Wallet -1000000000.000000000000000001 DOGE",
        "Assets:Wallet 1234564.000000000000000000 AVAX",
        "Assets:Broker 5.000000000000000001 ATOM",
        "Equity:Start -5.000000000000000001 ATOM",
        "Equity:Start -0.000000000000000001 DOT",
        "Equity:Earnings:Previous -2.000000000000000001 SOL",
        "Equity:Conversions:Previous 0.523456789012345678 ETH",
        "Equity:Conversions:Previous 3.000000000000000001 LTC",
    ):
        assert leg in legs
    entries, _ = _reload(tmp_path, text)
    assert _held(entries)["Assets:Wallet", "ETH"] == Decimal("0.476543210987654323")


def test_the_closed_year_moves_the_amounts_its_entries_print(tmp_path: Path) -> None:
    """The refund's blank leg prints `-100.00 USD`, so its transfer leaves the account at nothing."""
    refund = '2025-03-01 * "Refund"\n  Assets:Wallet  90 PTS @@ 100.00 USD\n  Income:Gains\n'

    text = _export(tmp_path, OPENS + SALARY + refund + EUROS, OLD_YEAR)

    legs = _legs(text)
    assert legs[legs.index("Income:Gains 100.00 USD") + 1] == "Equity:Earnings:Current -100.00 USD"
    assert "Equity:Conversions:Current 200.00 USD @ 0 NOTHING" in legs
    entries, _ = _reload(tmp_path, text)
    totals = inventory.Inventory()
    for entry in entries:
        if isinstance(entry, data.Transaction):
            for posting in entry.postings:
                if posting.account == "Income:Gains":
                    totals.add_position(posting)
    assert totals.is_empty()


def test_a_padding_that_makes_up_for_a_residue_is_one_too(tmp_path: Path) -> None:
    """Padded to a whole 5000 JPY, the bank's `-0.000000000000000000000001 JPY` was stated by the pad's two legs."""
    pad = "2025-07-01 pad Assets:Bank Equity:Start\n2025-07-02 balance Assets:Bank  5000 JPY\n"

    legs = _legs(_export(tmp_path, OPENS + YEN.replace("300000", "35000") + pad))

    assert "Assets:Bank 5000 JPY" in legs
    assert not [leg for leg in legs if leg.startswith("Equity:Start")]


@pytest.mark.parametrize("account", ["Liabilities:Card:Visa", "Liabilities:Card"])
def test_a_later_assertion_in_whole_units_still_holds(tmp_path: Path, account: str) -> None:
    """Sold at cost, the lot gives back `9999.999999999999999999999999 JPY`: from `-10000 JPY` that is not 0 JPY."""
    ledger = f"""{OPENS}2025-01-01 open Liabilities:Card:Visa
2025-06-01 * "Buy"
  Assets:Broker  3 FUND {{{{10000 JPY}}}}
  Liabilities:Card:Visa
2025-06-02 * "Buy"
  Assets:Broker  3 FUND {{{{20000 JPY}}}}
  Assets:Bank
2026-02-01 * "Return"
  Assets:Broker  -3 FUND {{3333.333333333333333333333333 JPY}}
  Liabilities:Card:Visa
2026-02-02 balance {account}  0 JPY
"""

    text = _export(tmp_path, ledger)

    assert "Liabilities:Card:Visa -9999.999999999999999999999999 JPY" in _legs(text)
    assert "Assets:Bank -20000 JPY" in _legs(text)
    _reload(tmp_path, text)


def test_a_later_assertion_holds_beside_a_leg_that_prints_settled(tmp_path: Path) -> None:
    """In cents that return prints `100.00 USD`, so the opening balance it settles has to be `-100.00 USD`."""
    ledger = f"""{OPENS}2025-06-01 * "Buy"
  Assets:Broker  3 HOOL {{{{100.00 USD}}}}
  Liabilities:Card
2026-02-01 * "Return"
  Assets:Wallet  -90 PTS @@ 100.00 USD
  Liabilities:Card
2026-02-02 balance Liabilities:Card  0 USD
"""

    text = _export(tmp_path, ledger)

    assert "Liabilities:Card -100.00 USD" in _legs(text)
    _reload(tmp_path, text)


@pytest.mark.parametrize("bql", [NEW_YEAR, "PRINT FROM OPEN ON 2025-06-02 CLOSE ON 2026-01-01 CLEAR", OLD_YEAR])
def test_the_file_holds_what_the_ledger_holds(tmp_path: Path, bql: str) -> None:
    """Every account and currency, and nothing left in the account the balances come from."""
    ledger = OPENS + SALARY + LOT + YEN + COINS + EUROS + FOOD
    text = _export(tmp_path, ledger, bql)
    entries, errors, options = loader.load_file(str(tmp_path / "main.bean"))
    assert not errors
    if "OPEN ON" in bql:
        entries, _ = summarize.open_opt(entries, datetime.date.fromisoformat(bql.split()[4]), options)
    if "CLOSE ON" in bql:
        entries, _ = summarize.close_opt(entries, START, options)
        entries, _ = summarize.clear_opt(entries, None, options)

    reloaded, _ = _reload(tmp_path, text)

    assert _held(reloaded) == _held(entries)
    if bql == NEW_YEAR:
        opening = {key: number for key, number in _held(reloaded, START).items() if "Opening-Balances" in key[0]}
        assert opening == {}
        # A second year's file starts from the first one's.
        again = query.text_answer(tmp_path / "2026.bean", "PRINT FROM OPEN ON 2027-01-01")["text"]
        assert "Assets:Bank 2760.00 USD" in _legs(again)
        assert max(len(places) for places in re.findall(r"(?<!\{)\b\d+\.(\d+) (?:USD|JPY)(?!,)", again)) == 2


def test_queries_json_and_csv_keep_what_beancount_holds(tmp_path: Path) -> None:
    source = tmp_path / "main.bean"
    source.write_text(OPENS + SALARY + EUROS + FOOD)
    select = "SELECT account, number FROM OPEN ON 2026-01-01 WHERE account = 'Assets:Bank' AND flag = 'S'"

    assert "2900.000000000000000000000000" in query.text_answer(source, select, format="csv")["text"]
    printed = _bea(tmp_path, "--json", "-f", str(source), "query", NEW_YEAR)
    assert "2900.000000000000000000000000" in json.dumps(json.loads(printed.stdout)["data"])
    # The entries as directives are the export, however they are asked for.
    entries = query.text_answer(source, "SELECT DISTINCT entry FROM OPEN ON 2026-01-01", format="beancount")["text"]
    assert _legs(entries) == _legs(query.text_answer(source, NEW_YEAR)["text"])
