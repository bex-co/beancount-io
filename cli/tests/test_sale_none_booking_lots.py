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


def test_an_empty_cost_sale_from_an_account_holding_no_lots_names_the_account_that_holds_them(
    tmp_path: Path,
) -> None:
    # It kept upstream's bare refusal until w1/550, which names where the lots are.
    content = ACCOUNT.replace(
        'open Assets:Broker HOOL "NONE"', 'open Assets:Broker HOOL "NONE"\n2026-01-01 open Assets:Other "NONE"'
    )
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Other -2 HOOL {} @ 130 USD", "Assets:Cash 260 USD", "Income:Gains")

    assert code == 1, text
    assert "Too many missing numbers for currency group 'USD'" in text
    assert 'Assets:Other holds no HOOL on 2026-03-01, so "-2 HOOL {}" has no lot to sell.' in text
    assert "Assets:Broker: 10 HOOL {100 USD, 2026-01-02}, 5 HOOL {110 USD, 2026-01-03}" in text
    # NONE never fills `{}`, so the sale from the holder names its lot.
    assert _legs(text) == ["Assets:Broker -2 HOOL {100 USD, 2026-01-02} @ 130 USD"]
    assert ledger.read_text() == content


# w1/473. A `{}` sale whose other amounts are all stated leaves booking
# nothing to infer but the cost: NONE fills it from the other legs and dates it
# the sale's day, so `-2 HOOL {} @ 130 USD` beside 260 USD and -60 USD of gains
# wrote with exit 0 as a `-2 HOOL {100 USD, 2026-03-01}` short beside the lot.
# It gets the advice the same sale with its gains leg left open gets.
SHORT = (
    "sells HOOL that Assets:Broker holds at cost with a {} the other legs fill, which Beancount books as a new HOOL "
    "short dated 2026-03-01 instead of reducing a held lot."
)
ONE_LOT = "Assets:Broker -2 HOOL {100 USD, 2026-01-02} @ 130 USD"


@pytest.mark.parametrize("content", [ACCOUNT, OPTION], ids=["account-none", "option-none"])
@pytest.mark.parametrize(
    ("postings", "legs", "gains", "booked"),
    [
        (
            ["Assets:Broker -2 HOOL {} @ 130 USD", "Assets:Cash 260 USD", "Income:Gains -60 USD"],
            [ONE_LOT],
            "'Income:Gains' with no amount",
            "60",
        ),
        (
            ["Assets:Broker -2 HOOL {} @@ 260 USD", "Assets:Cash 260 USD", "Income:Gains -60 USD"],
            ["Assets:Broker -2 HOOL {100 USD, 2026-01-02} @@ 260 USD"],
            "'Income:Gains' with no amount",
            "60",
        ),
        # No price: the proceeds stated give it.
        (
            ["Assets:Broker -2 HOOL {}", "Assets:Cash 260 USD", "Income:Gains -60 USD"],
            [ONE_LOT],
            "'Income:Gains' with no amount",
            "60",
        ),
        # No gains leg: the cost filled is the proceeds, and no gain is booked.
        (
            ["Assets:Broker -2 HOOL {} @ 130 USD", "Assets:Cash 260 USD"],
            [ONE_LOT],
            "an income account such as 'Income:Gains' with no amount",
            "60",
        ),
        # No lot covers it: one leg per lot, as w1/472 splits it.
        (
            ["Assets:Broker -12 HOOL {} @ 130 USD", "Assets:Cash 1560 USD", "Income:Gains -340 USD"],
            [FIRST, SECOND],
            "'Income:Gains' with no amount",
            "340",
        ),
    ],
    ids=["priced", "total-price", "unpriced", "no-gains-leg", "split"],
)
def test_an_empty_cost_sale_stating_every_other_amount_is_refused_and_its_advice_books(
    tmp_path: Path, content: str, postings: list[str], legs: list[str], gains: str, booked: str
) -> None:
    ledger = _ledger(tmp_path, content)
    sale = postings[0]

    code, text = _add(ledger, *postings)

    assert code == 2, text
    assert f"--posting 1 '{sale}' {SHORT} {NONE}, and Assets:Broker holds 2 HOOL lots." in text
    assert f"with a gains leg to balance: {', '.join(repr(leg) for leg in legs)} and {gains}." in text
    assert text.endswith("Nothing was written.")
    assert ledger.read_text() == content

    proceeds = "Assets:Cash 1560 USD" if sale.startswith("Assets:Broker -12 ") else "Assets:Cash 260 USD"
    written, text = _add(ledger, *_legs(text), proceeds, "Income:Gains")
    assert written == 0, text
    # The books and the report agree, and no short stands beside the lots.
    assert _booked_gains(ledger) == [{"number": f"-{booked}", "currency": "USD"}]
    assert _gains(ledger) == {"USD": booked}
    assert "-2 HOOL {100 USD, 2026-03-01}" not in ledger.read_text()


@pytest.mark.parametrize("partial", [False, True], ids=["all-or-nothing", "partial"])
def test_a_bulk_row_stating_every_other_amount_is_refused_by_posting(tmp_path: Path, partial: bool) -> None:
    ledger = _ledger(tmp_path, ACCOUNT)
    rows = tmp_path / "rows.json"
    sale = [
        {"account": "Assets:Broker", "amount": "-2 HOOL {} @ 130 USD"},
        {"account": "Assets:Cash", "amount": "260 USD"},
        {"account": "Income:Gains", "amount": "-60 USD"},
    ]
    deposit = [{"account": "Assets:Cash", "amount": "10 USD"}, {"account": "Equity:Opening", "amount": "-10 USD"}]
    rows.write_text(
        json.dumps(
            [
                {"date": "2026-03-01", "narration": "Deposit", "postings": deposit},
                {"date": "2026-03-01", "narration": "Sell", "postings": sale},
            ]
        )
    )

    args = ["--file", str(ledger), "add", "transactions", "--from", str(rows)]
    result = _bea(tmp_path, *args, *(["--partial"] if partial else []))
    text = " ".join((result.stdout + result.stderr).split())

    assert result.returncode == 1, text
    assert f"Row 2, postings.0: 'Assets:Broker -2 HOOL {{}} @ 130 USD' {SHORT} {NONE}" in text
    assert _legs(text) == [ONE_LOT]
    if partial:
        assert ledger.read_text().count('"Deposit"') == 1
        assert '"Sell"' not in ledger.read_text()
    else:
        assert ledger.read_text() == ACCOUNT


def test_ask_text_stating_every_other_amount_is_refused(tmp_path: Path) -> None:
    from bea_engine import protocol
    from bea_engine.ledger import appending

    ledger = _ledger(tmp_path, ACCOUNT)
    text = (
        '2026-03-01 * "Sell"\n  Assets:Broker  -2 HOOL {} @ 130 USD\n  Assets:Cash  260 USD\n  Income:Gains  -60 USD\n'
    )

    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text, dry_run=True)

    assert str(refused.value).startswith(f"Write rejected: Assets:Broker -2 HOOL {{}} @ 130 USD {SHORT} {NONE}")
    assert f"'{ONE_LOT}' and 'Income:Gains' with no amount." in str(refused.value)
    assert ledger.read_text() == ACCOUNT


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        # More than everything held: no lot it could name covers it (w1/472).
        (ACCOUNT, ["Assets:Broker -20 HOOL {} @ 130 USD", "Assets:Cash 2600 USD", "Income:Gains -600 USD"]),
        # An account holding no lots opens a short, as NONE allows.
        (
            ACCOUNT.replace(
                'Assets:Broker HOOL "NONE"', 'Assets:Broker HOOL "NONE"\n2026-01-01 open Assets:Other "NONE"'
            ),
            ["Assets:Other -2 HOOL {} @ 130 USD", "Assets:Cash 260 USD", "Income:Gains -60 USD"],
        ),
        # A purchase at `{}` takes its cost from the cash.
        (ACCOUNT, ["Assets:Broker 2 HOOL {}", "Assets:Cash -240 USD"]),
        # A cost and date the other legs fill to that key a lot bought the same day reduce it.
        (
            LEDGER.format(option="", booking=' HOOL "NONE"', label="", day=3, cost=110, paid=550).replace(
                "2026-01-03", "2026-03-01"
            ),
            ["Assets:Broker -2 HOOL {}", "Assets:Cash 220 USD"],
        ),
        # STRICT fills `{}` from the one lot it matches.
        (
            LEDGER.format(option="", booking="", label="", day=3, cost=110, paid=550),
            ["Assets:Broker -15 HOOL {} @ 130 USD", "Assets:Cash 1950 USD", "Income:Gains -400 USD"],
        ),
    ],
    ids=["more-than-held", "no-lots", "purchase", "same-day-lot", "strict"],
)
def test_an_empty_cost_leg_that_opens_no_short_beside_a_lot_still_writes(
    tmp_path: Path, content: str, postings: list[str]
) -> None:
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, *postings)

    assert code == 0, text
    assert "Added 1 transaction" in text


IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data, position
from beancount.core.number import MISSING


class Sales:
    name = "sales"

    def identify(self, filepath):
        return filepath.endswith("trades.txt")

    def account(self, filepath):
        return "Assets:Broker"

    def extract(self, filepath, existing):
        cost = position.CostSpec(MISSING, None, MISSING, None, None, False)
        price = amount.Amount(Decimal("130"), "USD")
        postings = [
            data.Posting("Assets:Broker", amount.Amount(Decimal("-2"), "HOOL"), cost, price, None, None),
            data.Posting("Assets:Cash", amount.Amount(Decimal("260"), "USD"), None, None, None, None),
            data.Posting("Income:Gains", amount.Amount(Decimal("-60"), "USD"), None, None, None, None),
        ]
        meta = data.new_metadata(filepath, 1)
        day = datetime.date(2026, 3, 1)
        return [data.Transaction(meta, day, "*", None, "Sell", data.EMPTY_SET, data.EMPTY_SET, postings)]


CONFIG = [Sales()]
"""


def test_import_marks_a_sale_stating_every_other_amount_invalid(tmp_path: Path) -> None:
    from typer.testing import CliRunner

    from cli.main import app

    ledger = _ledger(tmp_path, ACCOUNT)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "trades.txt").write_text("HOOL")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "trades.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    runner = CliRunner()

    preview = runner.invoke(app, args)
    payload = json.loads(preview.stdout)
    data = payload.get("data") or payload["error"]["result"]
    assert [row["status"] for row in data["rows"]] == ["invalid"]
    assert f"{SHORT} {NONE}" in data["rows"][0]["reason"]
    assert f"'{ONE_LOT}' and 'Income:Gains' with no amount." in data["rows"][0]["reason"]

    applied = runner.invoke(app, [*args, "--apply"])
    assert applied.exit_code == 1, applied.output
    assert ledger.read_text() == ACCOUNT
