"""A lot that was spent, given away, earned or brought in is no holding (w1/734).

Coin that pays a network fee, a dinner or a gift leaves with its lot, so the
lot sits under Expenses at the cost it was bought for. `report holdings` tested
the account's root only for units with no cost (w1/256): it listed those lots
as still held and valued them, and a reward's income leg took the coin it
earned back off the total. Holdings are the lots under the Assets and
Liabilities roots, as on the balance sheet.
"""

from __future__ import annotations

import csv
import io
import json
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from bea_engine import report
from tests.test_report_holdings_register_frontend import _bea, _write

# A year of coin: a transfer with its fee, a dinner paid in euros, a gift, a
# staking reward, gas bought and all of it spent, and a coin loan.
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Coinbase
2026-01-01 open Assets:Wallet
2026-01-01 open Assets:Cash:EUR EUR
2026-01-01 open Liabilities:Loan
2026-01-01 open Income:Staking
2026-01-01 open Expenses:Fees
2026-01-01 open Expenses:Food
2026-01-01 open Expenses:Gifts
2026-01-01 open Equity:Opening
2026-01-01 * "Opening"
  Assets:Bank  20000.00 USD
  Equity:Opening
2026-01-10 * "Buy BTC"
  Assets:Coinbase  0.10 BTC {60000.00 USD}
  Assets:Bank  -6000.00 USD
2026-03-01 * "To the wallet, fee in coin"
  Assets:Coinbase  -0.05 BTC {60000.00 USD, 2026-01-10}
  Assets:Wallet  0.049 BTC {60000.00 USD, 2026-01-10}
  Expenses:Fees  0.001 BTC {60000.00 USD, 2026-01-10}
2026-04-01 * "Gift"
  Assets:Wallet  -0.009 BTC {60000.00 USD, 2026-01-10}
  Expenses:Gifts  0.009 BTC {60000.00 USD, 2026-01-10}
2026-05-01 * "Euros for the trip"
  Assets:Cash:EUR  300.00 EUR {1.10 USD}
  Assets:Bank  -330.00 USD
2026-05-02 * "Dinner"
  Assets:Cash:EUR  -45.50 EUR {1.10 USD, 2026-05-01}
  Expenses:Food  45.50 EUR {1.10 USD, 2026-05-01}
2026-06-01 * "Staking reward"
  Assets:Wallet  0.02 BTC {70000.00 USD}
  Income:Staking  -0.02 BTC {70000.00 USD}
2026-07-01 * "Gas for the year"
  Assets:Wallet  3 GAS {2.00 USD}
  Assets:Bank  -6.00 USD
2026-07-02 * "All of it spent"
  Assets:Wallet  -3 GAS {2.00 USD, 2026-07-01}
  Expenses:Fees  3 GAS {2.00 USD, 2026-07-01}
2026-08-01 * "Coin borrowed"
  Assets:Coinbase  0.03 BTC {80000.00 USD}
  Liabilities:Loan  -0.03 BTC {80000.00 USD}
2026-01-10 price BTC 60000.00 USD
2026-05-01 price EUR 1.10 USD
2026-12-31 price BTC 90000.00 USD
"""
HELD = [
    ("Assets:Cash:EUR", "EUR", "254.50", "279.95", "279.95"),
    ("Assets:Coinbase", "BTC", "0.08", "5400.00", "7200.00"),
    ("Assets:Wallet", "BTC", "0.060", "3800.00", "5400.00"),
    ("Liabilities:Loan", "BTC", "-0.03", "-2400.00", "-2700.00"),
]
RENAMED = {
    "Assets": "Activos",
    "Liabilities": "Pasivos",
    "Equity": "Capital",
    "Income": "Ingresos",
    "Expenses": "Gastos",
}


def _renamed(text: str) -> str:
    for name, own in RENAMED.items():
        text = text.replace(f"{name}:", f"{own}:")
    return "".join(f'option "name_{name.lower()}" "{own}"\n' for name, own in RENAMED.items()) + text


def _answer(tmp_path: Path, text: str, kind: str = "holdings", **options: Any) -> dict[str, Any]:
    return report.answer(_write(tmp_path, text), kind, **options)


def _rows(data: dict[str, Any], names: str = "account") -> list[tuple[Any, ...]]:
    """Each holding's account(s), commodity, units, cost basis and market value."""
    return [
        (
            group[names],
            group["commodity"],
            Decimal(group["units"]["number"]),
            Decimal(group["cost_basis"]["number"]),
            Decimal(group["market_value"]["number"]),
        )
        for group in data["groups"]
    ]


def _held(renamed: bool = False) -> list[tuple[Any, ...]]:
    return [
        (_renamed(f"{account}\n").splitlines()[-1] if renamed else account, commodity, *map(Decimal, amounts))
        for account, commodity, *amounts in HELD
    ]


@pytest.mark.parametrize("renamed", [False, True])
@pytest.mark.parametrize("time", ["2026", "2027", None])
def test_only_lots_in_balance_sheet_accounts_are_held(tmp_path: Path, renamed: bool, time: str | None) -> None:
    text = _renamed(LEDGER) if renamed else LEDGER
    options = {"time": time} if time else {}
    data = _answer(tmp_path, text, **options)

    assert _rows(data) == _held(renamed)
    assert data["totals"] == {"cost_basis": {"USD": Decimal("7079.95")}, "market_value": {"USD": Decimal("10179.95")}}
    # The balance sheet's assets and liabilities, less the dollars in the bank.
    # Its earnings still ask what the gas was worth, so it takes the gap.
    sheet = _answer(tmp_path, text, "balance-sheet", interval="yearly", allow_errors=True, **options)
    bank = Decimal("13664.00")
    assert Decimal(sheet["net_worth"]["USD"]) - bank == Decimal("10179.95")


def test_by_commodity_adds_up_only_what_is_held(tmp_path: Path) -> None:
    data = _answer(tmp_path, LEDGER, group_by="commodity", time="2026")

    assert _rows(data, "accounts") == [
        (
            ["Assets:Coinbase", "Assets:Wallet", "Liabilities:Loan"],
            "BTC",
            Decimal("0.110"),
            Decimal("6800.00"),
            Decimal("9900.00"),
        ),
        (["Assets:Cash:EUR"], "EUR", Decimal("254.50"), Decimal("279.95"), Decimal("279.95")),
    ]


def test_text_json_and_csv_list_the_same_rows(tmp_path: Path) -> None:
    command = ("--file", str(_write(tmp_path, LEDGER)), "report", "holdings", "--time", "2026")
    text = _bea(tmp_path, *command)
    assert text.returncode == 0, text.stderr
    assert "Expenses:" not in text.stdout
    assert "Income:" not in text.stdout
    assert "Cost basis:      7,079.95 USD" in text.stdout
    assert "Market value:    10,179.95 USD" in text.stdout

    data = json.loads(_bea(tmp_path, "--json", *command).stdout)["data"]
    assert _rows(data) == _held()

    rows = csv.DictReader(io.StringIO(_bea(tmp_path, *command, "--format", "csv").stdout))
    assert [
        (
            row["account"],
            row["commodity"],
            *(Decimal(row[column]) for column in ("units", "cost_basis", "market_value")),
        )
        for row in rows
    ] == _held()


def test_a_coin_held_no_more_needs_no_price(tmp_path: Path) -> None:
    # Nothing prices the gas. It is spent by the year's end, so the report
    # answers; while some was held, the gap was real and is still named.
    assert _answer(tmp_path, LEDGER, time="2026")["valuation"] == "complete"
    kept = LEDGER.replace("-3 GAS", "-2 GAS").replace("3 GAS {2.00 USD, 2026-07-01}", "2 GAS {2.00 USD, 2026-07-01}")
    data = _answer(tmp_path, kept, time="2026", allow_errors=True)
    assert data["missing_price_summary"] == ["GAS has no USD price at any date; valued at cost"]
    (gas,) = [group for group in data["groups"] if group["commodity"] == "GAS"]
    assert (gas["account"], gas["units"]["number"]) == ("Assets:Wallet", Decimal(1))


@pytest.mark.parametrize("pattern", ["Expenses", "Expenses:Fees", "Income:Staking"])
def test_an_account_filter_on_flows_answers_no_holdings(tmp_path: Path, pattern: str) -> None:
    command = ("--file", str(_write(tmp_path, LEDGER)), "report", "holdings", "--account", pattern)
    text = _bea(tmp_path, *command)
    assert text.returncode == 0, text.stderr
    assert text.stdout.splitlines()[-1] == "No holdings."

    data = json.loads(_bea(tmp_path, "--json", *command).stdout)["data"]
    assert data["groups"] == []
    assert data["totals"] == {"cost_basis": {}, "market_value": {}}

    table = _bea(tmp_path, *command, "--format", "csv")
    assert table.returncode == 0, table.stderr
    assert len(table.stdout.splitlines()) == 1


@pytest.mark.parametrize("conversion", [None, "units", "at_cost", "at_value"])
def test_shares_brought_in_at_a_cost_do_not_cancel(tmp_path: Path, conversion: str | None) -> None:
    # The equity leg carries the lot, so by commodity the ten shares vanished.
    text = """option "operating_currency" "USD"
2026-01-01 open Assets:Broker
2026-01-01 open Equity:Opening
2026-01-02 * "Opening lots"
  Assets:Broker  10 VTI {100.00 USD}
  Equity:Opening  -10 VTI {100.00 USD}
2026-06-01 price VTI 120.00 USD
"""
    for group_by, names in (("account", "Assets:Broker"), ("commodity", ["Assets:Broker"])):
        data = _answer(tmp_path, text, group_by=group_by, conversion=conversion)
        assert [(group.get("account") or group["accounts"], group["units"]["number"]) for group in data["groups"]] == [
            (names, Decimal(10))
        ]


def test_positions_on_the_balance_sheet_stay(tmp_path: Path) -> None:
    # A short, a loan, a lot at no cost, and a NONE account with lots of both signs.
    text = """option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Broker
2026-01-01 open Assets:Pool "NONE"
2026-01-01 open Liabilities:Loan
2026-01-01 open Equity:Opening
2026-01-02 * "Short"
  Assets:Broker  -5 HOOL {100.00 USD}
  Assets:Bank  500.00 USD
2026-01-03 * "Airdrop"
  Assets:Broker  7 UNI {0 USD}
2026-01-04 * "Loan"
  Assets:Bank  300.00 USD
  Liabilities:Loan  -3 HOOL {100.00 USD}
2026-01-05 * "In"
  Assets:Pool  4 HOOL {90.00 USD}
  Assets:Bank  -360.00 USD
2026-01-06 * "Out"
  Assets:Pool  -4 HOOL {110.00 USD}
  Assets:Bank  440.00 USD
2026-02-01 price HOOL 120.00 USD
2026-02-01 price UNI 2.00 USD
"""
    assert _rows(_answer(tmp_path, text)) == [
        ("Assets:Broker", "HOOL", Decimal(-5), Decimal(-500), Decimal(-600)),
        ("Assets:Broker", "UNI", Decimal(7), Decimal(0), Decimal(14)),
        ("Assets:Pool", "HOOL", Decimal(0), Decimal(-80), Decimal(0)),
        ("Liabilities:Loan", "HOOL", Decimal(-3), Decimal(-300), Decimal(-360)),
    ]


def test_an_account_outside_the_roots_is_named_as_not_shown_and_not_listed(tmp_path: Path) -> None:
    # An include's own `name_assets` never reaches the reports (w5/463), so its
    # lot is on no balance sheet. Holdings said "Not shown" and listed it.
    (tmp_path / "inc.beancount").write_text(
        """option "name_assets" "Aktiva"
2026-01-01 open Aktiva:Broker
2026-01-02 * "Buy"
  Aktiva:Broker  2 HOOL {100.00 USD}
  Equity:Opening  -200.00 USD
"""
    )
    text = """option "operating_currency" "USD"
include "inc.beancount"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Broker
2026-01-01 open Equity:Opening
2026-01-03 * "Buy"
  Assets:Broker  1 HOOL {100.00 USD}
  Assets:Bank  -100.00 USD
2026-02-01 price HOOL 120.00 USD
"""
    result = _bea(tmp_path, "--file", str(_write(tmp_path, text)), "report", "holdings")
    assert result.returncode == 0, result.stderr
    assert "Not shown: 1 account(s) outside the root ledger's account roots: Aktiva:Broker." in result.stderr
    assert "Aktiva" not in result.stdout
    assert "Market value:    120.00 USD" in result.stdout
