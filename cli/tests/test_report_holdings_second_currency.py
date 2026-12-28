"""Holdings value units held without a cost as the balance sheet does (w1/731).

100,000 KES in a ledger pricing KES in EUR and EUR in USD read 770.00 USD in
`report holdings`, and "KES has no USD price at any date" with Net Worth
`Unavailable` in the balance sheet. Stock Beancount steps through a second
currency only for a lot costed in it, so holdings now leave such units as they
are, and the missing-price line says which currencies do price them.
"""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any

import pytest

from bea_engine import report
from tests.test_report_holdings_register_frontend import _bea, _write

HEAD = """option "operating_currency" "USD"
2026-01-01 open Assets:Bank
2026-01-01 open Assets:Deposit
2026-01-01 open Assets:Broker
2026-01-01 open Assets:Broker2
2026-01-01 open Equity:Opening
2026-01-02 * "Opening"
  Assets:Bank  1000.00 USD
  Equity:Opening
"""
KES = """2026-01-03 * "Deposit"
  Assets:Deposit  100000 KES @@ 770.00 USD
  Assets:Bank  -770.00 USD
"""
CHAIN = "2026-01-01 price EUR 1.10 USD\n2026-01-01 price KES 0.0070 EUR\n"
SHARES = """2026-01-03 * "Buy"
  Assets:Broker  3 AAPL @ 200 USD
  Assets:Bank  -600 USD
"""
LOT = """2026-01-04 * "Buy a lot"
  Assets:Broker  2 AAPL {200 USD}
  Assets:Bank  -400 USD
"""
LINE = "KES has no USD price at any date; shown in units (KES is priced in EUR only; add a direct KES price in USD)"


def _answer(tmp_path: Path, kind: str, text: str, **options: Any) -> dict[str, Any]:
    return report.answer(_write(tmp_path, text), kind, allow_errors=True, **options)


def _values(data: dict[str, Any]) -> list[tuple[str, str]]:
    """Each holding's units and market value, as `3 AAPL`."""
    return [
        (
            f"{group['units']['number']} {group['units']['currency']}",
            f"{group['market_value']['number'].normalize():f} {group['market_value']['currency']}",
        )
        for group in data["groups"]
    ]


def test_every_report_answers_the_deposit_alike(tmp_path: Path) -> None:
    ledger = str(_write(tmp_path, HEAD + CHAIN + KES))
    kinds = (["report", "holdings"], ["report", "balance-sheet"], ["report", "overview"], ["balance", "Assets"])
    for kind in kinds:
        strict = _bea(tmp_path, "--file", ledger, "--json", *kind)
        assert strict.returncode == 1, kind
        error = json.loads(strict.stderr)["error"]
        assert error["details"] == [LINE], kind
        assert error["result"]["missing_prices"] == [{"from": "KES", "to": "USD"}], kind

    partial = _bea(tmp_path, "--file", ledger, "report", "holdings", "--allow-errors")
    assert partial.returncode == 0, partial.stderr
    assert "770.00 USD" not in partial.stdout
    assert LINE in partial.stderr

    table = _bea(tmp_path, "--file", ledger, "report", "holdings", "--allow-errors", "--format", "csv")
    assert table.returncode == 0, table.stderr
    (row,) = csv.DictReader(io.StringIO(table.stdout))
    assert (row["market_value"], row["market_value_currency"], row["cost_basis"]) == ("100000", "KES", "")

    # What the line asks for settles it, in both reports.
    ledger = str(_write(tmp_path, HEAD + CHAIN + KES + "2026-01-01 price KES 0.0077 USD\n"))
    valued = _bea(tmp_path, "--file", ledger, "report", "holdings")
    assert valued.returncode == 0, valued.stderr
    assert "770.00 USD" in valued.stdout
    assert _bea(tmp_path, "--file", ledger, "report", "balance-sheet").returncode == 0


@pytest.mark.parametrize("group_by", ["account", "commodity"])
@pytest.mark.parametrize("lot_in", ["Assets:Broker", "Assets:Broker2"])
def test_a_costed_lot_steps_through_its_cost_currency_and_the_rest_do_not(
    tmp_path: Path, group_by: str, lot_in: str
) -> None:
    # Joined to the lot's row, the 3 AAPL took its step through USD; in
    # another account they had none to take. The layout changes nothing.
    text = HEAD + SHARES + LOT.replace("Assets:Broker ", f"{lot_in} ")
    text += "2026-01-05 price AAPL 220 USD\n2026-01-05 price USD 0.5 EUR\n"
    data = _answer(tmp_path, "holdings", text, conversion="EUR", group_by=group_by)

    assert sorted(_values(data)) == [("2 AAPL", "220 EUR"), ("3 AAPL", "3 AAPL")]
    assert data["totals"]["cost_basis"] == {"EUR": 200}
    assert data["missing_prices"] == [{"from": "AAPL", "to": "EUR"}]
    sheet = _answer(tmp_path, "balance-sheet", text, conversion="EUR")
    assert data["missing_price_summary"] == sheet["missing_price_summary"]
    brokers = [node["balance"] for node in sheet["assets"]["children"] if "Broker" in node["account"]]
    assert {c: sum(b.get(c, 0) for b in brokers) for c in ("AAPL", "EUR")} == {"AAPL": 3, "EUR": 220}


@pytest.mark.parametrize(
    ("body", "conversion", "values"),
    [
        (SHARES + "2026-01-05 price AAPL 210 USD\n", "USD", [("3 AAPL", "630 USD")]),
        (KES + "2026-01-01 price USD 125 KES\n", "USD", [("100000 KES", "800 USD")]),
        (KES + CHAIN, "KES", [("100000 KES", "100000 KES")]),
        (KES + CHAIN, "EUR", [("100000 KES", "700 EUR")]),
        (KES + CHAIN, "at_value", [("100000 KES", "700 EUR")]),
        (KES + CHAIN, "units", [("100000 KES", "700 EUR")]),
        (LOT + "2026-01-05 price AAPL 220 USD\n" + CHAIN, "EUR", [("2 AAPL", "400 EUR")]),
        (
            KES + SHARES + CHAIN + "2026-01-05 price AAPL 210 USD\n",
            "USD",
            [("3 AAPL", "630 USD"), ("100000 KES", "100000 KES")],
        ),
    ],
    ids=[
        "quoted-in-the-target",
        "quoted-the-other-way-round",
        "already-in-the-target",
        "another-target",
        "at_value",
        "units",
        "costed-lot-through-its-cost-currency",
        "only-some-priced",
    ],
)
def test_what_keeps_its_value(tmp_path: Path, body: str, conversion: str, values: list[tuple[str, str]]) -> None:
    assert _values(_answer(tmp_path, "holdings", HEAD + body, conversion=conversion)) == values


NEVER = "KES has no USD price at any date; shown in units"


@pytest.mark.parametrize("kind", ["holdings", "balance-sheet"])
@pytest.mark.parametrize(
    ("prices", "line"),
    [
        ("price EUR 1.10 USD", NEVER),
        (
            "price KES 0.0070 EUR\n2026-01-01 price KES 0.0060 GBP\n2026-01-01 price KES 0.0062 CHF",
            NEVER + " (KES is priced in CHF, EUR and GBP only; add a direct KES price in USD)",
        ),
        # Quoted once each way, the pair is one the price map lists in neither
        # direction: GBP is still a currency KES is priced in.
        (
            "price KES 0.0070 EUR\n2026-01-01 price KES 0.0060 GBP\n2026-01-02 price GBP 166 KES",
            NEVER + " (KES is priced in EUR and GBP only; add a direct KES price in USD)",
        ),
        # A share priced in KES does not price KES, though `-x HOOL` would convert it.
        ("price HOOL 9000 KES", NEVER),
        (
            "price HOOL 9000 KES\n2026-01-01 price KES 0.0070 EUR",
            NEVER + " (KES is priced in EUR; add a direct KES price in USD)",
        ),
        ("price GBP 0 KES", NEVER),
        # "At any date" covers a quote after the report's end too.
        ("price EUR 1.10 USD\n2027-01-01 price KES 0.0070 EUR", LINE),
    ],
    ids=["none", "several", "both-ways", "a-share", "a-share-and-a-currency", "zero-the-other-way", "later-quote"],
)
def test_the_line_names_what_does_price_it(tmp_path: Path, kind: str, prices: str, line: str) -> None:
    text = HEAD + KES + f"2026-01-01 {prices}\n"

    assert _answer(tmp_path, kind, text, time="2026")["missing_price_summary"] == [line]


@pytest.mark.parametrize("kind", ["holdings", "balance-sheet"])
def test_a_later_price_in_the_target_keeps_the_dated_line(tmp_path: Path, kind: str) -> None:
    text = HEAD + KES + CHAIN + "2027-01-01 price KES 0.0077 USD\n"
    (line,) = _answer(tmp_path, kind, text, time="2026")["missing_price_summary"]

    assert line.startswith("KES → USD has no price before 2027-01-01; earlier ")
    assert "priced in" not in line


def test_the_line_reads_a_price_back_from_an_operating_currency(tmp_path: Path) -> None:
    text = HEAD + KES + "2026-01-01 price USD 129 KES\n"
    lines = _answer(tmp_path, "balance-sheet", text, conversion="GBP")["missing_price_summary"]

    assert lines == [
        "KES has no GBP price at any date; shown in units (KES is priced in USD only; add a direct KES price in GBP)",
        "USD has no GBP price at any date; shown in units (USD is priced in KES only; add a direct USD price in GBP)",
    ]


def test_a_lot_at_a_cost_names_the_direct_price_it_lacks(tmp_path: Path) -> None:
    text = HEAD + CHAIN + KES.replace("KES @@ 770.00 USD", "KES {0.0077 USD}")
    (line,) = _answer(tmp_path, "holdings", text)["missing_price_summary"]

    assert line == LINE.replace("shown in units", "valued at cost")


@pytest.mark.parametrize("opening", [False, True], ids=["lots-only", "beside-an-opening-balance"])
def test_lots_waiting_on_their_cost_currencys_rate_are_not_told_to_price_each_share(
    tmp_path: Path, opening: bool
) -> None:
    # One USD price in EUR values every USD lot, so the line does not ask for
    # an AAPL price. 5 AAPL opened against Equity net to nothing across the
    # sheet's accounts, but they are units without a cost and do need one.
    text = HEAD + LOT + "2026-01-05 price AAPL 220 USD\n"
    if opening:
        text += '2026-01-02 * "Opening"\n  Assets:Broker2  5 AAPL\n  Equity:Opening\n'
    lines = _answer(tmp_path, "balance-sheet", text, conversion="EUR")["missing_price_summary"]

    hint = " (AAPL is priced in USD only; add a direct AAPL price in EUR)" if opening else ""
    assert lines[0] == f"AAPL has no EUR price at any date; shown in units{hint}"
