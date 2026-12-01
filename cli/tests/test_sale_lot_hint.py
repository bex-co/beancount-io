"""A share sale written without its lot is told to reduce the lot, priced, with a gains leg (w1/398).

The refusal offered a price alone (`-4 HOOL @ 120 USD`). Beancount books that
as a new uncosted short beside the lot, `bea check` passes, the gain is never
booked and the remaining shares lose their cost basis in every report.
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
2026-01-01 open Assets:Broker:HOOL HOOL{booking}
2026-01-01 open Assets:Broker:Cash USD
2026-01-01 open Assets:Wallet EUR
2026-01-01 open Income:Gains USD
2026-01-01 open Equity:Opening USD

2026-01-02 * "Fund"
  Assets:Broker:Cash  2000.00 USD
  Equity:Opening
"""
HELD = OPENS.format(booking="") + (
    '\n2026-01-05 * "Buy"\n  Assets:Broker:HOOL  10 HOOL {100 USD}\n  Assets:Broker:Cash\n'
)
TWO_LOTS = (
    '\n2026-01-05 * "Buy"\n  Assets:Broker:HOOL  3 HOOL {100 USD}\n  Assets:Broker:Cash\n'
    '\n2026-01-08 * "Buy"\n  Assets:Broker:HOOL  5 HOOL {110 USD}\n  Assets:Broker:Cash\n'
)
SALE = "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance:"
GAINS = "an income account such as 'Income:Gains' with no amount"
FILLED = "Assets:Broker:Cash was given no amount, so Beancount filled in HOOL from the other legs."
# What the refusal offered before: a price alone, which leaves the lot whole.
PRICE_ONLY = ("market price", "rate paid", "-4 HOOL @", "{100 USD}' or")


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


def _add(tmp_path: Path, content: str, *postings: str) -> tuple[int, str, Path]:
    ledger = tmp_path / "main.bean"
    if not ledger.exists():
        ledger.write_text(content)
    args = ["--file", str(ledger), "add", "transaction", "Sell", "--date", "2026-02-01"]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(tmp_path, *args)
    return result.returncode, " ".join((result.stdout + result.stderr).split()), ledger


@pytest.mark.parametrize(
    ("postings", "hint"),
    [
        # The cash stated gives the price: 480 / 4.
        (
            ["Assets:Broker:Cash 480 USD"],
            f"{SALE} 'Assets:Broker:HOOL -4 HOOL {{}} @ 120 USD' and {GAINS}.",
        ),
        # Left for Beancount to fill, the cash names no price and must be written.
        (
            ["Assets:Broker:Cash"],
            f"{FILLED} {SALE} 'Assets:Broker:HOOL -4 HOOL {{}} @ PRICE USD', "
            f"'Assets:Broker:Cash PROCEEDS USD' and {GAINS}.",
        ),
        # The gains leg written takes the gain; the price-only form would leave it zero.
        (
            ["Assets:Broker:Cash 480 USD", "Income:Gains"],
            f"{SALE} 'Assets:Broker:HOOL -4 HOOL {{}} @ 120 USD' and 'Income:Gains' with no amount.",
        ),
    ],
    ids=["cash-stated", "cash-left-out", "gains-leg-written"],
)
def test_a_bare_sale_is_told_the_lot_the_price_and_a_gains_leg(tmp_path: Path, postings: list[str], hint: str) -> None:
    code, text, ledger = _add(tmp_path, HELD, "Assets:Broker:HOOL -4 HOOL", *postings)

    assert code == 1, text
    assert hint in text
    for wrong in PRICE_ONLY:
        assert wrong not in text
    assert ledger.read_text() == HELD


def test_following_the_hint_books_the_gain(tmp_path: Path) -> None:
    code, text, ledger = _add(tmp_path, HELD, "Assets:Broker:HOOL -4 HOOL", "Assets:Broker:Cash 480 USD")
    assert code == 1, text
    suggested = re.search(r"with a gains leg to balance: '([^']+)'", text)
    assert suggested is not None, text

    code, text, _ = _add(tmp_path, HELD, suggested[1], "Assets:Broker:Cash 480 USD", "Income:Gains")
    assert code == 0, text
    report = _bea(tmp_path, "--file", str(ledger), "--json", "report", "capital-gains")
    assert report.returncode == 0, report.stderr
    data = json.loads(report.stdout)["data"]
    assert data["totals"]["one_year_or_less"] == {"USD": "80"}
    assert [row["sold"] for row in data["rows"]] == ["2026-02-01"]


@pytest.mark.parametrize(
    ("booking", "sold", "cash", "lot"),
    [
        # `{}` is ambiguous among two lots under STRICT: name the oldest that covers the sale.
        ("", "-4", "480", "{110 USD, 2026-01-08}"),
        ("", "-2", "250", "{100 USD, 2026-01-05}"),
        # The whole holding, and FIFO booking, book `{}` without ambiguity.
        ("", "-8", "960", "{}"),
        (' "FIFO"', "-4", "480", "{}"),
        # NONE booking never matches `{}` to a lot.
        (' "NONE"', "-4", "480", "{110 USD, 2026-01-08}"),
    ],
    ids=["strict-covering-lot", "strict-oldest-lot", "strict-whole-holding", "fifo", "none"],
)
def test_the_example_names_a_lot_the_booking_method_accepts(
    tmp_path: Path, booking: str, sold: str, cash: str, lot: str
) -> None:
    content = OPENS.format(booking=booking) + TWO_LOTS
    code, text, ledger = _add(tmp_path, content, f"Assets:Broker:HOOL {sold} HOOL", f"Assets:Broker:Cash {cash} USD")
    assert code == 1, text
    suggested = re.search(r"with a gains leg to balance: '([^']+)'", text)
    assert suggested is not None, text
    assert suggested[1].startswith(f"Assets:Broker:HOOL {sold} HOOL {lot} @ "), text

    code, text, _ = _add(tmp_path, content, suggested[1], f"Assets:Broker:Cash {cash} USD", "Income:Gains")
    assert code == 0, text
    assert suggested[1] in " ".join(ledger.read_text().split())


def test_bulk_row_gets_the_same_sale_hint(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(HELD)
    rows = tmp_path / "rows.json"
    rows.write_text(
        json.dumps(
            [
                {
                    "date": "2026-02-01",
                    "narration": "Sell 4",
                    "postings": [
                        {"account": "Assets:Broker:HOOL", "amount": "-4 HOOL"},
                        {"account": "Assets:Broker:Cash", "amount": "480 USD"},
                    ],
                }
            ]
        )
    )
    result = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows))
    text = " ".join((result.stdout + result.stderr).split())

    assert result.returncode == 1, text
    assert "Row 1:" in text
    assert f"{SALE} 'Assets:Broker:HOOL -4 HOOL {{}} @ 120 USD' and {GAINS}." in text
    assert "market price" not in text
    assert ledger.read_text() == HELD


@pytest.mark.parametrize(
    ("postings", "hint"),
    [
        (
            ["Assets:Wallet -100 EUR", "Assets:Broker:Cash"],
            "price the EUR leg at the rate paid: 'Assets:Wallet -100 EUR @ RATE USD'",
        ),
        (
            ["Assets:Wallet -100 EUR", "Assets:Broker:Cash 108 USD"],
            "For a currency exchange, use a price annotation",
        ),
    ],
    ids=["cash-left-out", "cash-stated"],
)
def test_a_currency_nothing_holds_at_cost_keeps_the_price_form(tmp_path: Path, postings: list[str], hint: str) -> None:
    code, text, _ = _add(tmp_path, HELD, *postings)

    assert code == 1, text
    assert hint in text
    assert "For a sale" not in text
