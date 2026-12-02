"""A sale no single lot covers is told to sell from each lot in its own leg, oldest first (w1/441).

Under the default STRICT booking, `-12 HOOL` against lots of 10 and 5 was
told to sell `-12 HOOL {100 USD, 2026-01-02}`, the oldest lot, which holds
only 10: the hint, followed, was refused "Not enough lots". The `{}` form got
upstream's bare "Ambiguous matches" with no next step.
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
{option}
2026-01-01 open Assets:Broker{booking}
2026-01-01 open Assets:Cash USD
2026-01-01 open Income:Gains USD
2026-01-01 open Equity:Opening USD

2026-01-01 * "Fund"
  Assets:Cash  5000 USD
  Equity:Opening

2026-01-02 * "Buy"
  Assets:Broker  10 HOOL {{100 USD}}
  Assets:Cash  -1000 USD

2026-01-03 * "Buy"
  Assets:Broker  5 HOOL {{110 USD}}
  Assets:Cash  -550 USD
"""
STRICT = LEDGER.format(option="", booking="")
FIRST = "Assets:Broker -10 HOOL {100 USD, 2026-01-02} @ 130 USD"
SECOND = "Assets:Broker -2 HOOL {110 USD, 2026-01-03} @ 130 USD"
SPLIT = "reduce the lots oldest first, one priced leg each, since no single lot holds the units sold"
AMBIGUOUS = "STRICT booking matches {} only to an account's one lot or its whole holding"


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


def _ledger(tmp_path: Path, content: str = STRICT) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _add(ledger: Path, *postings: str) -> tuple[int, str]:
    args = ["--file", str(ledger), "add", "transaction", "Sell", "--date", "2026-03-01"]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(ledger.parent, *args)
    return result.returncode, " ".join((result.stdout + result.stderr).split())


def _legs(text: str) -> list[str]:
    # The sale legs the hint names, in order.
    hint = text.split("with a gains leg to balance: ", 1)[1]
    return re.findall(r"'(Assets:Broker [^']+)'", hint)


@pytest.mark.parametrize(
    ("sale", "code", "lead"),
    [
        # A price and no lot: the w1/437 refusal.
        ("Assets:Broker -12 HOOL @ 130 USD", 2, ""),
        # A total that divides exactly is each leg's unit price.
        ("Assets:Broker -12 HOOL @@ 1560 USD", 2, ""),
        # No cost and no price: the w1/398 hint on the filled-in gains leg.
        ("Assets:Broker -12 HOOL", 1, "Income:Gains was given no amount"),
        # The `{}` form `bea add transaction --help` shows, which STRICT finds ambiguous.
        ("Assets:Broker -12 HOOL {} @ 130 USD", 1, f"{AMBIGUOUS}, and Assets:Broker holds 2 HOOL lots."),
        ("Assets:Broker -12 HOOL {}", 1, f"{AMBIGUOUS}, and Assets:Broker holds 2 HOOL lots."),
    ],
    ids=["price-no-lot", "total-price", "bare", "empty-cost-priced", "empty-cost"],
)
def test_a_sale_no_lot_covers_is_split_across_lots_and_the_split_books(
    tmp_path: Path, sale: str, code: int, lead: str
) -> None:
    ledger = _ledger(tmp_path)

    refused, text = _add(ledger, sale, "Assets:Cash 1560 USD", "Income:Gains")

    assert refused == code, text
    assert lead in text
    assert f"{SPLIT}, with a gains leg to balance: '{FIRST}', '{SECOND}' and " in text
    assert "{100 USD, 2026-01-02}' and" not in text  # the one-lot form that was refused
    assert ledger.read_text() == STRICT

    written, text = _add(ledger, *_legs(text), "Assets:Cash 1560 USD", "Income:Gains")
    assert written == 0, text
    report = _bea(tmp_path, "--file", str(ledger), "--json", "report", "capital-gains")
    assert report.returncode == 0, report.stderr
    assert json.loads(report.stdout)["data"]["totals"]["one_year_or_less"] == {"USD": "340"}


def test_a_total_that_does_not_divide_becomes_a_placeholder_on_each_leg(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, "Assets:Broker -12 HOOL @@ 1561 USD", "Assets:Cash 1561 USD")

    assert code == 2, text
    assert _legs(text) == [
        "Assets:Broker -10 HOOL {100 USD, 2026-01-02} @ PRICE USD",
        "Assets:Broker -2 HOOL {110 USD, 2026-01-03} @ PRICE USD",
    ]
    assert "130.08" not in text


def test_an_ambiguous_sale_with_the_cash_left_out_is_told_to_state_the_proceeds(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, "Assets:Broker -12 HOOL {} @ 130 USD", "Assets:Cash")

    assert code == 1, text
    assert (
        f"'{FIRST}', '{SECOND}', 'Assets:Cash PROCEEDS USD' and an income account such as 'Income:Gains' "
        "with no amount."
    ) in text


def test_strict_with_size_gets_the_split_on_an_ambiguous_sale(tmp_path: Path) -> None:
    content = LEDGER.format(option='option "booking_method" "STRICT_WITH_SIZE"', booking="")
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Broker -12 HOOL {} @ 130 USD", "Assets:Cash 1560 USD", "Income:Gains")

    assert code == 1, text
    assert "or a lot of exactly the units sold" in text
    assert _legs(text) == [FIRST, SECOND]


@pytest.mark.parametrize(
    ("amount", "where", "gains"),
    [
        ("-12 HOOL @ 130 USD", "Row 1, postings.0: ", "an income account such as 'Income:Gains'"),
        ("-12 HOOL {} @ 130 USD", "Row 1: ", "'Income:Gains'"),
    ],
    ids=["price-no-lot", "empty-cost"],
)
def test_a_bulk_row_gets_the_split(tmp_path: Path, amount: str, where: str, gains: str) -> None:
    ledger = _ledger(tmp_path)
    rows = tmp_path / "rows.json"
    postings = [
        {"account": "Assets:Broker", "amount": amount},
        {"account": "Assets:Cash", "amount": "1560 USD"},
        {"account": "Income:Gains"},
    ]
    rows.write_text(json.dumps([{"date": "2026-03-01", "narration": "Sell", "postings": postings}]))

    result = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows))
    text = " ".join((result.stdout + result.stderr).split())

    assert result.returncode == 1, text
    assert where in text
    assert f"{SPLIT}, with a gains leg to balance: '{FIRST}', '{SECOND}' and {gains} with no amount." in text
    assert ledger.read_text() == STRICT


@pytest.mark.parametrize(
    ("content", "sale", "legs"),
    [
        # A lot that covers the sale is still named alone.
        (STRICT, "Assets:Broker -5 HOOL @ 130 USD", ["Assets:Broker -5 HOOL {100 USD, 2026-01-02} @ 130 USD"]),
        (STRICT, "Assets:Broker -4 HOOL {} @ 130 USD", ["Assets:Broker -4 HOOL {100 USD, 2026-01-02} @ 130 USD"]),
        # The whole holding books `{}` under STRICT.
        (STRICT, "Assets:Broker -15 HOOL @ 130 USD", ["Assets:Broker -15 HOOL {} @ 130 USD"]),
        # FIFO booking picks the lots itself.
        (
            LEDGER.format(option="", booking=' "FIFO"'),
            "Assets:Broker -12 HOOL @ 130 USD",
            ["Assets:Broker -12 HOOL {} @ 130 USD"],
        ),
        # More than everything held: no split covers it, so the oldest lot stays.
        (STRICT, "Assets:Broker -20 HOOL @ 130 USD", ["Assets:Broker -20 HOOL {100 USD, 2026-01-02} @ 130 USD"]),
    ],
    ids=["covering-lot", "covering-lot-empty-cost", "whole-holding", "fifo", "more-than-held"],
)
def test_a_sale_one_lot_or_booking_settles_is_not_split(
    tmp_path: Path, content: str, sale: str, legs: list[str]
) -> None:
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, sale, "Assets:Cash 520 USD", "Income:Gains")

    assert code in (1, 2), text
    assert _legs(text) == legs
    assert SPLIT not in text
    assert ledger.read_text() == content


def test_an_empty_cost_sale_larger_than_the_holding_keeps_upstreams_refusal(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, "Assets:Broker -20 HOOL {} @ 130 USD", "Assets:Cash 2600 USD", "Income:Gains")

    assert code == 1, text
    assert 'Ambiguous matches for "-20 HOOL {}"' in text
    assert "For a sale" not in text
    assert ledger.read_text() == STRICT
