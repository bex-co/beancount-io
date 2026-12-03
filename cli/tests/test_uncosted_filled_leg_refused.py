"""A sale or purchase with neither a cost nor a price, balanced by a leg left without an amount, is refused (w1/457).

`-3 VTI` beside `390.00 USD` and a gains leg with no amount balances anything
when the gains account's open names no currency, as every income account
`bea init --preset personal@1 --module investments@1` writes does: Beancount
fills the gains leg with the cash and the shares. It was written with exit 0
and no warning, `bea check` passed, the lot stayed whole beside a `-3 VTI`
short, `Income:CapitalGains` held `3 VTI` and all the proceeds as income, and
`report capital-gains` said "No sales". A purchase written the same way left
the cash account holding `-5 VTI`.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import appending
from cli.main import app
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "USD"
{option}
2026-01-01 open Assets:Broker{booking}
2026-01-01 open Assets:Broker2
2026-01-01 open Assets:Bank
2026-01-01 open Assets:Cash USD
2026-01-01 open Income:Gains{gains}

2026-01-02 * "Buy"
  Assets:Broker  10 HOOL {{100 USD}}
  Assets:Cash  -1000 USD
"""
HELD = OPENS.format(option="", booking="", gains="")
LEG = "Assets:Broker -3 HOOL"
TAIL = (
    "sells HOOL that Assets:Broker holds at cost with neither a lot nor a price, and Beancount balanced it by "
    "filling Income:Gains, which was given no amount, with 3 HOOL: the lot stays whole and no gain is booked."
)
HINT = (
    "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance: "
    "'Assets:Broker -3 HOOL {} @ 130 USD' and 'Income:Gains' with no amount."
)
SALE = f"'{LEG}' {TAIL} {HINT}"
REPRO = [LEG, "Assets:Cash 390 USD", "Income:Gains"]

IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data


class Sales:
    name = "sales"

    def identify(self, filepath):
        return filepath.endswith("trades.txt")

    def account(self, filepath):
        return "Assets:Broker"

    def extract(self, filepath, existing):
        meta = data.new_metadata(filepath, 1)
        sold = data.Posting("Assets:Broker", amount.Amount(Decimal("-3"), "HOOL"), None, None, None, None)
        cash = data.Posting("Assets:Cash", amount.Amount(Decimal("390"), "USD"), None, None, None, None)
        gains = data.Posting("Income:Gains", None, None, None, None, None)
        return [
            data.Transaction(meta, datetime.date(2026, 3, 1), "*", None, "Sell",
                             data.EMPTY_SET, data.EMPTY_SET, [sold, cash, gains])
        ]


CONFIG = [Sales()]
"""


def _ledger(tmp_path: Path, content: str = HELD) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _add(ledger: Path, *postings: str) -> tuple[int, str]:
    args = ["--file", str(ledger), "add", "transaction", "Sell", "--date", "2026-03-01"]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(ledger.parent, *args)
    return result.returncode, " ".join((result.stdout + result.stderr).split())


def test_a_bare_sale_balanced_by_a_gains_leg_is_refused_with_the_sale_form(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, *REPRO)

    assert code == 2, text
    assert text == f"Error: --posting 1 {SALE} Nothing was written."
    assert ledger.read_text() == HELD


def test_json_names_the_same_refusal(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    result = _bea(
        tmp_path, "--json", "--file", str(ledger), "add", "transaction", "Sell", "--date", "2026-03-01",
        *[arg for posting in REPRO for arg in ("--posting", posting)],
    )  # fmt: skip

    assert result.returncode == 2, result.stdout + result.stderr
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "usage"
    assert error["message"] == f"--posting 1 {SALE} Nothing was written."
    assert ledger.read_text() == HELD


def test_following_the_sale_form_books_the_gain(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    code, text = _add(ledger, *REPRO)
    assert code == 2, text
    suggested = re.search(r"with a gains leg to balance: '([^']+)'", text)
    assert suggested is not None, text

    code, text = _add(ledger, suggested[1], "Assets:Cash 390 USD", "Income:Gains")

    assert code == 0, text
    report = _bea(tmp_path, "--file", str(ledger), "--json", "report", "capital-gains")
    assert report.returncode == 0, report.stderr
    assert json.loads(report.stdout)["data"]["totals"]["one_year_or_less"] == {"USD": "90"}


def test_a_preset_ledger_refuses_the_sale_it_would_have_written(tmp_path: Path) -> None:
    books = tmp_path / "books"
    created = _bea(
        tmp_path, "--no-input", "init", str(books), "--preset", "personal@1", "--module", "investments@1",
        "--currency", "USD", "--date", "2026-01-01",
    )  # fmt: skip
    assert created.returncode == 0, created.stderr or created.stdout
    ledger = books / "main.bean"
    bought = _bea(
        tmp_path, "--file", str(ledger), "add", "transaction", "Buy VTI", "--date", "2026-02-02",
        "-p", "Assets:Brokerage 10 VTI {100.00 USD}", "-p", "Assets:Bank -1000.00 USD",
    )  # fmt: skip
    assert bought.returncode == 0, bought.stderr or bought.stdout
    before = ledger.read_text()

    sold = _bea(
        tmp_path, "--json", "--file", str(ledger), "add", "transaction", "Sell VTI", "--date", "2026-03-02",
        "-p", "Assets:Brokerage -3 VTI", "-p", "Assets:Bank 390.00 USD", "-p", "Income:CapitalGains",
    )  # fmt: skip
    bought_bare = _bea(
        tmp_path, "--file", str(ledger), "add", "transaction", "Buy more", "--date", "2026-03-03",
        "-p", "Assets:Brokerage 5 VTI", "-p", "Assets:Bank",
    )  # fmt: skip

    assert sold.returncode == 2, sold.stdout + sold.stderr
    message = json.loads(sold.stderr)["error"]["message"]
    assert "filling Income:CapitalGains, which was given no amount, with 3 VTI" in message
    assert "'Assets:Brokerage -3 VTI {} @ 130.00 USD' and 'Income:CapitalGains' with no amount." in message
    assert bought_bare.returncode == 2, bought_bare.stdout + bought_bare.stderr
    text = " ".join(bought_bare.stderr.split())
    assert "filling Assets:Bank, which was given no amount, with -5 VTI" in text
    assert "For a purchase, record the cost per unit: 'Assets:Brokerage 5 VTI {COST USD}'." in text
    assert ledger.read_text() == before


def test_strict_booking_among_several_lots_names_the_oldest_covering_lot(tmp_path: Path) -> None:
    content = HELD + '\n2026-01-08 * "Buy"\n  Assets:Broker  5 HOOL {110 USD}\n  Assets:Cash  -550 USD\n'
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, *REPRO)

    assert code == 2, text
    assert "'Assets:Broker -3 HOOL {100 USD, 2026-01-02} @ 130 USD' and 'Income:Gains' with no amount." in text
    assert ledger.read_text() == content


def test_a_filled_cash_leg_is_told_to_state_the_proceeds(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, LEG, "Assets:Bank")

    assert code == 2, text
    assert "filling Assets:Bank, which was given no amount, with 3 HOOL" in text
    assert (
        "'Assets:Broker -3 HOOL {} @ PRICE USD', 'Assets:Bank PROCEEDS USD' and an income account such as "
        "'Income:Gains' with no amount."
    ) in text
    assert ledger.read_text() == HELD


@pytest.mark.parametrize(
    ("postings", "filled", "cost"),
    [
        (["Assets:Broker 5 HOOL", "Assets:Bank"], "Assets:Bank", "{COST USD}"),
        # The cash stated gives the cost: 600 / 5.
        (["Assets:Broker 5 HOOL", "Assets:Cash -600 USD", "Income:Gains"], "Income:Gains", "{120 USD}"),
    ],
    ids=["cash-filled", "cash-stated"],
)
def test_a_bare_purchase_balanced_by_a_filled_leg_is_told_its_cost(
    tmp_path: Path, postings: list[str], filled: str, cost: str
) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, *postings)

    assert code == 2, text
    assert (
        "--posting 1 'Assets:Broker 5 HOOL' buys HOOL that Assets:Broker holds at cost with neither a cost nor a "
        f"price, and Beancount balanced it by filling {filled}, which was given no amount, with -5 HOOL: the units "
        "have no cost basis beside the lot and a sale at cost cannot reduce them. For a purchase, record the cost "
        f"per unit: 'Assets:Broker 5 HOOL {cost}'. Nothing was written."
    ) in text
    assert ledger.read_text() == HELD


def test_a_gains_account_that_refuses_the_shares_keeps_its_own_refusal(tmp_path: Path) -> None:
    content = OPENS.format(option="", booking="", gains=" USD")
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, *REPRO)

    assert code == 1, text
    assert "Income:Gains was given no amount, so Beancount filled in HOOL from the other legs." in text
    assert "'Assets:Broker -3 HOOL {} @ 130 USD' and 'Income:Gains' with no amount." in text
    assert "neither a lot nor a price" not in text
    assert ledger.read_text() == content


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        # An in-kind move into an account that already holds the commodity.
        (
            HELD + '\n2026-01-03 * "Buy"\n  Assets:Broker2  1 HOOL {100 USD}\n  Assets:Cash  -100 USD\n',
            [LEG, "Assets:Broker2"],
        ),
        (
            HELD.replace("open Assets:Broker2", "open Assets:Broker2 HOOL"),
            [LEG, "Assets:Broker2"],
        ),
        # NONE booking keeps mixed inventories on purpose, set for the ledger or the account.
        (OPENS.format(option='option "booking_method" "NONE"', booking="", gains=""), REPRO),
        (OPENS.format(option="", booking=' "NONE"', gains=""), REPRO),
        # A commodity the account holds no lots of.
        (HELD, ["Assets:Broker2 -3 HOOL", "Assets:Cash 390 USD", "Income:Gains"]),
        # Shares the account holds with no cost cover the sale.
        (
            HELD + '\n2026-01-05 * "Gift"\n  Assets:Broker  5 HOOL @ 100 USD\n  Income:Gains  -500 USD\n',
            REPRO,
        ),
        # An ordinary expense, its cash leg filled.
        (HELD, ["Assets:Cash -12 USD", "Income:Gains"]),
    ],
    ids=[
        "transfer-to-holder",
        "transfer-to-open-naming-it",
        "none-booking",
        "none-account-booking",
        "no-lots",
        "uncosted-holding",
        "cash",
    ],
)
def test_a_filled_leg_that_sells_no_lot_is_still_written(tmp_path: Path, content: str, postings: list[str]) -> None:
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, *postings)

    assert code == 0, text
    assert ledger.read_text() != content


def test_bulk_rows_are_refused_per_row_and_partial_writes_the_rest(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    rows = tmp_path / "rows.json"
    sale = [
        {"account": "Assets:Broker", "amount": "-3 HOOL"},
        {"account": "Assets:Cash", "amount": "390 USD"},
        {"account": "Income:Gains"},
    ]
    interest = [{"account": "Assets:Cash", "amount": "5 USD"}, {"account": "Income:Gains"}]
    rows.write_text(
        json.dumps(
            [
                {"date": "2026-03-01", "narration": "Sell", "postings": sale},
                {"date": "2026-03-02", "narration": "Interest", "postings": interest},
            ]
        )
    )

    whole = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows))
    text = " ".join((whole.stdout + whole.stderr).split())
    assert whole.returncode == 1, text
    assert "1 of 2 row(s) failed validation; nothing was written." in text
    assert f"Row 1, postings.0: {SALE}" in text
    assert ledger.read_text() == HELD

    partial = _bea(tmp_path, "--json", "--file", str(ledger), "add", "transactions", "--from", str(rows), "--partial")
    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["message"] == "Added 1 of 2 transactions; 1 row was rejected."
    assert error["details"] == [f"Row 1, postings.0: {SALE}"]
    assert error["result"]["written_rows"] == [1]
    written = ledger.read_text()[len(HELD) :]
    assert '"Interest"' in written
    assert "HOOL" not in written


def test_import_marks_the_bare_sale_invalid(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "trades.txt").write_text("HOOL")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "trades.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    runner = CliRunner()

    preview = runner.invoke(app, args)
    payload = json.loads(preview.stdout)
    data = payload.get("data") or payload["error"]["result"]
    assert [row["status"] for row in data["rows"]] == ["invalid"]
    assert SALE in data["rows"][0]["reason"]

    applied = runner.invoke(app, [*args, "--apply"])
    assert applied.exit_code == 1, applied.output
    assert ledger.read_text() == HELD


def test_ask_text_selling_a_lot_through_a_filled_leg_is_refused(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    text = '2026-03-01 * "Sell"\n  Assets:Broker  -3 HOOL\n  Assets:Cash  390 USD\n  Income:Gains\n'

    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text, dry_run=True)

    assert str(refused.value) == f"Write rejected: {LEG} {TAIL} {HINT}"
    assert ledger.read_text() == HELD
