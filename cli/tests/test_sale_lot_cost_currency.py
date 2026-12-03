"""A sale's lot advice names only lots costed in the sale's currency (w1/458).

One account can hold a commodity at cost in two currencies, a stock bought on
two exchanges. A sale priced in USD reduces only a USD lot: Beancount refuses a
cost and a price in different currencies, and books `{}` at a USD price as a
USD cost. The sale hint chose among every lot, so it named
`{90 EUR, 2026-01-02} @ 130 USD`, which bea then refused ("Cost and price
currencies must match: EUR != USD"), and the ambiguous `{}` hint counted lots
upstream never considered.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
OPENS = """option "operating_currency" "USD"
2026-01-01 open Assets:Broker
2026-01-01 open Assets:Cash
2026-01-01 open Income:Gains
2026-01-01 open Equity:Opening-Balances
"""
# The oldest lot is the EUR one, which the hint named.
ONE = (
    OPENS
    + """2026-01-02 * "Buy EU"
  Assets:Broker  5 HOOL {90 EUR}
  Equity:Opening-Balances
2026-01-04 * "Buy US"
  Assets:Broker  10 HOOL {100 USD}
  Equity:Opening-Balances
"""
)
# No USD lot covers 12, so the hint splits; the EUR lot sits between them.
SPLIT = (
    OPENS
    + """2026-01-02 * "Buy A"
  Assets:Broker  10 HOOL {100 USD, "grant-a"}
  Equity:Opening-Balances
2026-01-03 * "Buy B"
  Assets:Broker  5 HOOL {90 EUR}
  Equity:Opening-Balances
2026-01-04 * "Buy C"
  Assets:Broker  5 HOOL {100 USD, 2026-01-04, "grant-c"}
  Equity:Opening-Balances
"""
)
ONLY_EUR = (
    OPENS
    + """2026-01-02 * "Buy EU"
  Assets:Broker  5 HOOL {90 EUR}
  Equity:Opening-Balances
2026-01-03 * "Buy EU"
  Assets:Broker  5 HOOL {95 EUR}
  Equity:Opening-Balances
"""
)
GRANT_A = 'Assets:Broker -10 HOOL {100 USD, 2026-01-02, "grant-a"} @ 130 USD'
GRANT_C = 'Assets:Broker -2 HOOL {100 USD, 2026-01-04, "grant-c"} @ 130 USD'
ELSEWHERE = (
    "For a sale of shares held at cost, price it in its lot's currency: Assets:Broker holds HOOL only at a cost in "
    "EUR, and Beancount reduces a lot only at a price in its cost currency, not at one in USD. Price the sale in EUR, "
    "and the USD proceeds at their EUR rate, with a gains leg to balance."
)


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _ledger(tmp_path: Path, content: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _add(ledger: Path, *postings: str, json_output: bool = False) -> tuple[int, str]:
    args = [*(["--json"] if json_output else []), "--file", str(ledger), "add", "transaction", "Sell"]
    args += ["--date", "2026-03-01"]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(ledger.parent, *args)
    if json_output:
        error = json.loads(result.stderr)["error"]
        return result.returncode, " ".join([error["message"], *error.get("details", [])])
    return result.returncode, " ".join((result.stdout + result.stderr).split())


def _legs(text: str) -> list[str]:
    # The sale legs the hint names, in order.
    hint = text.split("with a gains leg to balance: ", 1)[1]
    return re.findall(r"'(Assets:Broker [^']+)'", hint)


def _gains(tmp_path: Path, ledger: Path) -> dict[str, str]:
    report = _bea(tmp_path, "--file", str(ledger), "--json", "report", "capital-gains")
    assert report.returncode == 0, report.stderr
    return json.loads(report.stdout)["data"]["totals"]["one_year_or_less"]


# The three ways a sale reaches the hint: a price and no lot (w1/437), neither
# a cost nor a price with the gains leg filled (w1/457), and the same with no
# gains leg, which does not balance (w1/398).
SALES = [
    ("{units} @ 130 USD", ["Income:Gains"], 2),
    ("{units}", ["Income:Gains"], 2),
    ("{units}", [], 1),
]
SALE_IDS = ["price-no-lot", "bare-filled-gains", "bare-unbalanced"]


@pytest.mark.parametrize(("sale", "rest", "code"), SALES, ids=SALE_IDS)
@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_a_usd_sale_beside_an_older_eur_lot_is_told_the_usd_lot(
    tmp_path: Path, sale: str, rest: list[str], code: int, json_output: bool
) -> None:
    ledger = _ledger(tmp_path, ONE)

    refused, text = _add(
        ledger, f"Assets:Broker {sale.format(units='-3 HOOL')}", "Assets:Cash 390 USD", *rest, json_output=json_output
    )

    assert refused == code, text
    assert _legs(text) == ["Assets:Broker -3 HOOL {} @ 130 USD"]
    assert "EUR" not in text
    assert ledger.read_text() == ONE

    written, text = _add(ledger, *_legs(text), "Assets:Cash 390 USD", "Income:Gains")
    assert written == 0, text
    assert _gains(tmp_path, ledger) == {"USD": "90"}


@pytest.mark.parametrize(
    ("sale", "rest", "code", "lead"),
    [
        *[(sale.format(units="-12 HOOL"), rest, code, "") for sale, rest, code in SALES],
        # The `{}` form STRICT finds ambiguous counts only the lots upstream matched.
        (
            "-12 HOOL {} @ 130 USD",
            ["Income:Gains"],
            1,
            'Ambiguous matches for "-12 HOOL {}": 10 HOOL {100 USD, 2026-01-02, "grant-a"}, '
            '5 HOOL {100 USD, 2026-01-04, "grant-c"} STRICT booking matches {} only to an account\'s one lot or its '
            "whole holding, and Assets:Broker holds 2 HOOL lots at a cost in USD.",
        ),
        # With no price, upstream takes the cost currency from the proceeds.
        ("-12 HOOL {}", ["Income:Gains"], 1, "and Assets:Broker holds 2 HOOL lots at a cost in USD."),
    ],
    ids=[*SALE_IDS, "empty-cost-priced", "empty-cost"],
)
@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_a_usd_split_skips_the_eur_lot_and_books(
    tmp_path: Path, sale: str, rest: list[str], code: int, lead: str, json_output: bool
) -> None:
    ledger = _ledger(tmp_path, SPLIT)

    refused, text = _add(ledger, f"Assets:Broker {sale}", "Assets:Cash 1560 USD", *rest, json_output=json_output)

    assert refused == code, text
    assert lead in text
    assert _legs(text) == [GRANT_A, GRANT_C]
    assert "holds 3 HOOL lots" not in text
    assert "EUR" not in text
    assert ledger.read_text() == SPLIT

    written, text = _add(ledger, *_legs(text), "Assets:Cash 1560 USD", "Income:Gains")
    assert written == 0, text
    assert _gains(tmp_path, ledger) == {"USD": "360"}


def test_a_eur_sale_is_told_the_eur_lot_though_a_usd_lot_is_older(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, SPLIT)

    code, text = _add(ledger, "Assets:Broker -3 HOOL @ 120 EUR", "Assets:Cash 390 USD @@ 360 EUR", "Income:Gains")

    assert code == 2, text
    assert _legs(text) == ["Assets:Broker -3 HOOL {} @ 120 EUR"]
    assert "grant-a" not in text

    written, text = _add(ledger, *_legs(text), "Assets:Cash 390 USD @@ 360 EUR", "Income:Gains")
    assert written == 0, text
    assert _gains(tmp_path, ledger) == {"EUR": "90"}


def test_a_filled_cash_leg_is_told_the_usd_lot(tmp_path: Path) -> None:
    # Cash that takes only USD, left without an amount, filled with HOOL: the
    # inferred-currency advice prices the sale in the cash's currency.
    content = ONE.replace("open Assets:Cash\n", "open Assets:Cash USD\n")
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Broker -3 HOOL", "Assets:Cash")

    assert code == 1, text
    assert "Assets:Cash was given no amount" in text
    assert _legs(text) == ["Assets:Broker -3 HOOL {} @ PRICE USD"]
    assert "EUR" not in text
    assert ledger.read_text() == content


@pytest.mark.parametrize(("sale", "rest", "code"), SALES, ids=SALE_IDS)
@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_a_usd_sale_of_shares_held_only_in_eur_is_told_to_price_it_in_eur(
    tmp_path: Path, sale: str, rest: list[str], code: int, json_output: bool
) -> None:
    ledger = _ledger(tmp_path, ONLY_EUR)

    refused, text = _add(
        ledger, f"Assets:Broker {sale.format(units='-3 HOOL')}", "Assets:Cash 390 USD", *rest, json_output=json_output
    )

    assert refused == code, text
    assert ELSEWHERE in text
    assert "{90 EUR" not in text
    assert "{95 EUR" not in text
    assert "reduce the lot" not in text
    assert ledger.read_text() == ONLY_EUR

    # What the advice describes books: the sale priced in EUR, the USD proceeds at their EUR rate.
    priced = ["Assets:Broker -3 HOOL {90 EUR, 2026-01-02} @ 120 EUR", "Assets:Cash 390 USD @@ 360 EUR", "Income:Gains"]
    written, text = _add(ledger, *priced)
    assert written == 0, text
    assert _gains(tmp_path, ledger) == {"EUR": "90"}


def test_lots_in_two_other_currencies_are_both_named(tmp_path: Path) -> None:
    content = ONLY_EUR.replace("{95 EUR}", "{80 GBP}")
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Broker -3 HOOL @ 130 USD", "Assets:Cash 390 USD", "Income:Gains")

    assert code == 2, text
    assert "Assets:Broker holds HOOL only at a cost in EUR or GBP" in text
    assert "Price the sale in EUR or GBP, and the USD proceeds at their EUR or GBP rate" in text
    assert ledger.read_text() == content


def test_a_bulk_row_gets_the_usd_split(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, SPLIT)
    rows = tmp_path / "rows.json"
    postings = [
        {"account": "Assets:Broker", "amount": "-12 HOOL @ 130 USD"},
        {"account": "Assets:Cash", "amount": "1560 USD"},
        {"account": "Income:Gains"},
    ]
    rows.write_text(json.dumps([{"date": "2026-03-01", "narration": "Sell", "postings": postings}]))

    result = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows))
    text = " ".join((result.stdout + result.stderr).split())

    assert result.returncode == 1, text
    assert "Row 1, postings.0: " in text
    assert _legs(text) == [GRANT_A, GRANT_C]
    assert ledger.read_text() == SPLIT
