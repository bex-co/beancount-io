"""Under NONE booking, a sale no single lot covers is told one leg per lot, and `{}` the lots to name (w1/472).

NONE was left on the single-lot path when w1/441 split such a sale for
STRICT: `-12 HOOL` against lots of 10 and 5 was told to sell
`-12 HOOL {100 USD, 2026-01-02}`. Followed, that wrote with exit 0, reduced
the lot by key and opened a `-2 HOOL` short at its cost and date, booking
360 USD of gains that `report capital-gains` read as 300. NONE never fills
`{}` from a held lot, so the `{}` form `bea add transaction --help` shows was
refused with only upstream's "Too many missing numbers" and no next step.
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
  Assets:Broker  10 HOOL {{100 USD{label}}}
  Assets:Cash  -1000 USD

2026-01-0{day} * "Buy"
  Assets:Broker  5 HOOL {{{cost} USD}}
  Assets:Cash  -{paid} USD
"""
ACCOUNT = LEDGER.format(option="", booking=' HOOL "NONE"', label="", day=3, cost=110, paid=550)
OPTION = LEDGER.format(option='option "booking_method" "NONE"', booking="", label="", day=3, cost=110, paid=550)
FIRST = "Assets:Broker -10 HOOL {100 USD, 2026-01-02} @ 130 USD"
SECOND = "Assets:Broker -2 HOOL {110 USD, 2026-01-03} @ 130 USD"
SPLIT = "reduce the lots oldest first, one priced leg each, since no single lot holds the units sold"
NONE = "NONE booking never fills {} from a held lot, so a sale names the lot it reduces"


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


def _add(ledger: Path, *postings: str) -> tuple[int, str]:
    args = ["--file", str(ledger), "add", "transaction", "Sell", "--date", "2026-03-01"]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(ledger.parent, *args)
    return result.returncode, " ".join((result.stdout + result.stderr).split())


def _legs(text: str) -> list[str]:
    # The sale legs the hint names, in order.
    hint = text.split("with a gains leg to balance: ", 1)[1]
    return re.findall(r"'(Assets:(?:Broker|Stock) [^']+)'", hint)


def _gains(ledger: Path) -> dict[str, str]:
    report = _bea(ledger.parent, "--file", str(ledger), "--json", "report", "capital-gains")
    assert report.returncode == 0, report.stderr
    return json.loads(report.stdout)["data"]["totals"]["one_year_or_less"]  # type: ignore[no-any-return]


def _booked_gains(ledger: Path) -> list[dict[str, str]]:
    query = _bea(
        ledger.parent, "--file", str(ledger), "--json", "query", "SELECT sum(position) WHERE account = 'Income:Gains'"
    )
    assert query.returncode == 0, query.stderr
    return [position["units"] for position in json.loads(query.stdout)["data"]["rows"][0][0]]


@pytest.mark.parametrize("content", [ACCOUNT, OPTION], ids=["account-none", "option-none"])
@pytest.mark.parametrize(
    ("sale", "lead"),
    [
        # No cost and no price: the w1/398 hint on the filled-in gains leg.
        ("Assets:Broker -12 HOOL", "Income:Gains was given no amount"),
        # The `{}` form `bea add transaction --help` shows, which NONE never fills.
        ("Assets:Broker -12 HOOL {} @ 130 USD", f"{NONE}, and Assets:Broker holds 2 HOOL lots."),
        ("Assets:Broker -12 HOOL {}", f"{NONE}, and Assets:Broker holds 2 HOOL lots."),
    ],
    ids=["bare", "empty-cost-priced", "empty-cost"],
)
def test_a_none_sale_no_lot_covers_is_split_across_lots_and_the_split_books(
    tmp_path: Path, content: str, sale: str, lead: str
) -> None:
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, sale, "Assets:Cash 1560 USD", "Income:Gains")

    assert code == 1, text
    assert lead in text
    assert f"{SPLIT}, with a gains leg to balance: '{FIRST}', '{SECOND}' and 'Income:Gains' with no amount." in text
    assert "-12 HOOL {100 USD, 2026-01-02}" not in text  # the one-lot form that opened a short
    assert ledger.read_text() == content

    written, text = _add(ledger, *_legs(text), "Assets:Cash 1560 USD", "Income:Gains")
    assert written == 0, text
    # The books and the report agree: 300 USD from the first lot, 40 USD from the second.
    assert _booked_gains(ledger) == [{"number": "-340", "currency": "USD"}]
    assert _gains(ledger) == {"USD": "340"}


def test_the_help_examples_empty_cost_sale_names_the_one_lot_and_following_it_writes(tmp_path: Path) -> None:
    content = """option "operating_currency" "USD"
option "booking_method" "NONE"
2026-01-01 open Assets:Stock
2026-01-01 open Assets:Checking USD
2026-01-01 open Income:Gains USD
2026-01-01 open Equity:Opening USD
2026-01-01 * "Fund"
  Assets:Checking  5000 USD
  Equity:Opening
2026-01-02 * "Buy"
  Assets:Stock  10 AAPL {100 USD}
  Assets:Checking  -1000 USD
"""
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Stock -2 AAPL {} @ 120 USD", "Assets:Checking 240 USD", "Income:Gains")

    assert code == 1, text
    assert "Too many missing numbers for currency group 'USD'" in text
    assert (
        f"{NONE}, and Assets:Stock holds 1 AAPL lot. For a sale of shares held at cost, reduce the lot and price it, "
        "with a gains leg to balance: 'Assets:Stock -2 AAPL {100 USD, 2026-01-02} @ 120 USD' and 'Income:Gains' "
        "with no amount."
    ) in text
    assert ledger.read_text() == content

    written, text = _add(ledger, *_legs(text), "Assets:Checking 240 USD", "Income:Gains")
    assert written == 0, text
    assert _gains(ledger) == {"USD": "40"}


def test_an_empty_cost_sale_with_the_cash_left_out_is_told_to_state_the_proceeds(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ACCOUNT)

    code, text = _add(ledger, "Assets:Broker -12 HOOL {} @ 130 USD", "Assets:Cash", "Income:Gains -340 USD")

    assert code == 1, text
    assert (
        f"'{FIRST}', '{SECOND}', 'Assets:Cash PROCEEDS USD' and an income account such as 'Income:Gains' "
        "with no amount."
    ) in text
    assert ledger.read_text() == ACCOUNT


def test_lots_sharing_a_cost_and_date_are_each_named_alone(tmp_path: Path) -> None:
    # NONE matches nothing by spec, so the unlabeled lot beside a labeled one
    # at the same cost and date is reduced by its own key, unlike STRICT (w1/463).
    content = LEDGER.format(option="", booking=' "NONE"', label=', "rsu"', day=2, cost=100, paid=500)
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Broker -12 HOOL {} @ 130 USD", "Assets:Cash 1560 USD", "Income:Gains")

    assert code == 1, text
    assert _legs(text) == [
        'Assets:Broker -10 HOOL {100 USD, 2026-01-02, "rsu"} @ 130 USD',
        "Assets:Broker -2 HOOL {100 USD, 2026-01-02} @ 130 USD",
    ]

    written, text = _add(ledger, *_legs(text), "Assets:Cash 1560 USD", "Income:Gains")
    assert written == 0, text
    assert _gains(ledger) == {"USD": "360"}


@pytest.mark.parametrize(
    ("amount", "lead", "legs"),
    [
        ("-1 HOOL {} @ 130 USD", NONE, ["Assets:Broker -1 HOOL {100 USD, 2026-01-02} @ 130 USD"]),
        ("-12 HOOL", "Income:Gains was given no amount", [FIRST, SECOND]),
    ],
    ids=["empty-cost", "bare"],
)
@pytest.mark.parametrize("partial", [False, True], ids=["all-or-nothing", "partial"])
def test_a_bulk_row_gets_the_advice(tmp_path: Path, amount: str, lead: str, legs: list[str], partial: bool) -> None:
    ledger = _ledger(tmp_path, ACCOUNT)
    rows = tmp_path / "rows.json"
    proceeds = "130 USD" if amount.startswith("-1 ") else "1560 USD"
    postings = [
        {"account": "Assets:Broker", "amount": amount},
        {"account": "Assets:Cash", "amount": proceeds},
        {"account": "Income:Gains"},
    ]
    rows.write_text(json.dumps([{"date": "2026-03-01", "narration": "Sell", "postings": postings}]))

    args = ["--file", str(ledger), "add", "transactions", "--from", str(rows)]
    result = _bea(tmp_path, *args, *(["--partial"] if partial else []))
    text = " ".join((result.stdout + result.stderr).split())

    assert result.returncode == 1, text
    assert "Row 1: " in text
    assert lead in text
    assert _legs(text) == legs
    assert ledger.read_text() == ACCOUNT


@pytest.mark.parametrize(
    ("sale", "legs"),
    [
        # A lot that covers the sale is still named alone.
        ("Assets:Broker -5 HOOL", ["Assets:Broker -5 HOOL {100 USD, 2026-01-02} @ 104 USD"]),
        ("Assets:Broker -4 HOOL {} @ 130 USD", ["Assets:Broker -4 HOOL {100 USD, 2026-01-02} @ 130 USD"]),
        # More than everything held: no split covers it, so the oldest lot stays.
        ("Assets:Broker -20 HOOL", ["Assets:Broker -20 HOOL {100 USD, 2026-01-02} @ 26 USD"]),
    ],
    ids=["covering-lot", "covering-lot-empty-cost", "more-than-held"],
)
def test_a_none_sale_one_lot_settles_or_no_split_covers_is_not_split(
    tmp_path: Path, sale: str, legs: list[str]
) -> None:
    ledger = _ledger(tmp_path, ACCOUNT)

    code, text = _add(ledger, sale, "Assets:Cash 520 USD", "Income:Gains")

    assert code == 1, text
    assert _legs(text) == legs
    assert SPLIT not in text
    assert ledger.read_text() == ACCOUNT


def test_an_empty_cost_sale_larger_than_the_holding_keeps_upstreams_refusal(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ACCOUNT)

    code, text = _add(ledger, "Assets:Broker -20 HOOL {} @ 130 USD", "Assets:Cash 2600 USD", "Income:Gains")

    assert code == 1, text
    assert "Too many missing numbers for currency group 'USD'" in text
    assert "For a sale" not in text
    assert ledger.read_text() == ACCOUNT


def test_an_empty_cost_sale_from_an_account_holding_no_lots_keeps_upstreams_refusal(tmp_path: Path) -> None:
    content = ACCOUNT.replace(
        'open Assets:Broker HOOL "NONE"', 'open Assets:Broker HOOL "NONE"\n2026-01-01 open Assets:Other "NONE"'
    )
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Other -2 HOOL {} @ 130 USD", "Assets:Cash 260 USD", "Income:Gains")

    assert code == 1, text
    assert "Too many missing numbers for currency group 'USD'" in text
    assert "For a sale" not in text
    assert ledger.read_text() == content
