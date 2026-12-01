"""A share purchase written without a cost is told to record one (w1/396).

The refusal offered a price annotation, or for a commodity already held at
cost a sale example with `-1 HOOL`. Following the price advice wrote shares
with no cost basis, so a later sale of all of them could not reduce a lot.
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
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Broker:HOOL HOOL
2026-01-01 open Assets:Broker:Cash USD
2026-01-01 open Equity:Opening USD
2026-01-01 open Expenses:Travel EUR

2026-01-02 * "Fund"
  Assets:Broker:Cash  1000.00 USD
  Equity:Opening
"""
HELD = LEDGER + '\n2026-01-05 * "Buy"\n  Assets:Broker:HOOL  2 HOOL {100 USD}\n  Assets:Broker:Cash\n'
EXCHANGE = "For a currency exchange, use a price annotation"
REDUCTION = "For a commodity or stock reduction"
RATE_PAID = "price the HOOL leg at the rate paid"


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
        timeout=60,
    )


def _add(tmp_path: Path, content: str, *postings: str, date: str = "2026-01-06") -> tuple[int, str, Path]:
    ledger = tmp_path / "main.bean"
    if not ledger.exists():
        ledger.write_text(content)
    args = ["--file", str(ledger), "add", "transaction", "Buy", "--date", date]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(tmp_path, *args)
    return result.returncode, " ".join((result.stdout + result.stderr).split()), ledger


@pytest.mark.parametrize(
    ("content", "cash", "purchase", "alternative"),
    [
        # A first purchase reads exactly like a currency exchange, so both stay.
        (LEDGER, "Assets:Broker:Cash -200 USD", "'Assets:Broker:HOOL 2 HOOL {100 USD}'", EXCHANGE),
        # Left for Beancount to fill, the cash names no amount to divide.
        (LEDGER, "Assets:Broker:Cash", "'Assets:Broker:HOOL 2 HOOL {COST USD}'", RATE_PAID),
    ],
    ids=["cash-stated", "cash-left-out"],
)
def test_first_purchase_names_the_cost_before_the_exchange(
    tmp_path: Path, content: str, cash: str, purchase: str, alternative: str
) -> None:
    code, text, ledger = _add(tmp_path, content, "Assets:Broker:HOOL 2 HOOL", cash)

    assert code == 1, text
    assert f"record the cost per unit: {purchase}" in text
    assert alternative in text
    assert text.index(purchase) < text.index(alternative)
    assert REDUCTION not in text
    assert ledger.read_text() == content


@pytest.mark.parametrize(
    ("cash", "purchase"),
    [
        ("Assets:Broker:Cash -330 USD", "'Assets:Broker:HOOL 3 HOOL {110 USD}'"),
        ("Assets:Broker:Cash", "'Assets:Broker:HOOL 3 HOOL {COST USD}'"),
    ],
    ids=["cash-stated", "cash-left-out"],
)
def test_buying_more_of_a_held_commodity_names_the_cost_alone(tmp_path: Path, cash: str, purchase: str) -> None:
    code, text, ledger = _add(tmp_path, HELD, "Assets:Broker:HOOL 3 HOOL", cash)

    assert code == 1, text
    assert f"record the cost per unit: {purchase}" in text
    for wrong in (REDUCTION, "-1 HOOL", EXCHANGE, RATE_PAID):
        assert wrong not in text
    assert ledger.read_text() == HELD


def test_a_cost_that_does_not_divide_exactly_is_a_placeholder(tmp_path: Path) -> None:
    # 100 / 3 rounded would not balance against the cash either.
    code, text, _ = _add(tmp_path, HELD, "Assets:Broker:HOOL 3 HOOL", "Assets:Broker:Cash -100 USD")

    assert code == 1, text
    assert "record the cost per unit: 'Assets:Broker:HOOL 3 HOOL {COST USD}'" in text


def test_following_the_hint_leaves_every_share_sellable(tmp_path: Path) -> None:
    code, text, ledger = _add(tmp_path, HELD, "Assets:Broker:HOOL 3 HOOL", "Assets:Broker:Cash -330 USD")
    assert code == 1, text
    suggested = re.search(r"record the cost per unit: '([^']+)'", text)
    assert suggested is not None, text

    code, text, _ = _add(tmp_path, HELD, suggested[1], "Assets:Broker:Cash -330 USD")
    assert code == 0, text
    code, text, _ = _add(
        tmp_path,
        HELD,
        "Assets:Broker:HOOL -5 HOOL {} @ 120 USD",
        "Assets:Broker:Cash 600 USD",
        "Equity:Opening",
        date="2026-02-01",
    )
    assert code == 0, text
    assert "-5 HOOL {} @ 120 USD" in ledger.read_text()


def test_bulk_row_gets_the_same_purchase_hint(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(HELD)
    rows = tmp_path / "rows.json"
    rows.write_text(
        json.dumps(
            [
                {
                    "date": "2026-01-06",
                    "narration": "Buy more",
                    "postings": [
                        {"account": "Assets:Broker:HOOL", "amount": "3 HOOL"},
                        {"account": "Assets:Broker:Cash", "amount": "-330 USD"},
                    ],
                }
            ]
        )
    )
    result = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows))
    text = " ".join((result.stdout + result.stderr).split())

    assert result.returncode == 1, text
    assert "Row 1:" in text
    assert "record the cost per unit: 'Assets:Broker:HOOL 3 HOOL {110 USD}'" in text
    assert REDUCTION not in text
    assert ledger.read_text() == HELD


def test_foreign_currency_expense_keeps_only_the_exchange_hint(tmp_path: Path) -> None:
    code, text, _ = _add(tmp_path, LEDGER, "Expenses:Travel 100 EUR", "Assets:Broker:Cash -108 USD")

    assert code == 1, text
    assert EXCHANGE in text
    assert "For a purchase" not in text
