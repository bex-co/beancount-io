"""A sale typed with a price but no lot, against shares held at cost, is refused with the sale form (w1/437).

`-5 HOOL @ 120 USD` beside a `10 HOOL {100 USD}` lot loads cleanly: Beancount
books it as a new 5 HOOL short with no cost. It was written with exit 0, `bea
check` passed, `report capital-gains` said "No sales.", and the next purchase
at cost was refused "No position matches" with nothing naming the sale.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import appending
from cli.main import app

ROOT = Path(__file__).resolve().parents[1]
OPENS = """option "operating_currency" "USD"
{option}
2026-01-01 open Assets:Broker{booking}
2026-01-01 open Assets:Cash USD
2026-01-01 open Assets:Wallet EUR
2026-01-01 open Assets:Short
2026-01-01 open Income:Gains USD

2026-01-02 * "Buy"
  Assets:Broker  10 HOOL {{100 USD}}
  Assets:Cash  -1000 USD
"""
HELD = OPENS.format(option="", booking="")
LEG = "Assets:Broker -5 HOOL @ 120 USD"
TAIL = (
    "sells HOOL that Assets:Broker holds at cost for a price alone, which Beancount books as a new HOOL short "
    "beside the lot: the lot stays whole and no gain is booked."
)
HINT = (
    "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance: "
    "'Assets:Broker -5 HOOL {} @ 120 USD' and an income account such as 'Income:Gains' with no amount."
)
SALE = f"'{LEG}' {TAIL} {HINT}"
#: Where the transaction has a gains leg with no amount, the form keeps it.
WITH_GAINS = SALE.replace("an income account such as ", "")
ZERO_NET = "Refusing a zero-net transaction with an inferred balancing posting"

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
        out = []
        for line, currency in enumerate(open(filepath).read().split(), start=1):
            meta = data.new_metadata(filepath, line)
            price = amount.Amount(Decimal("120"), "USD")
            sold = data.Posting("Assets:Broker", amount.Amount(Decimal("-5"), currency), None, price, None, None)
            cash = data.Posting("Assets:Cash", amount.Amount(Decimal("600"), "USD"), None, None, None, None)
            out.append(
                data.Transaction(meta, datetime.date(2026, 3, line), "*", None, f"Sell {currency}",
                                 data.EMPTY_SET, data.EMPTY_SET, [sold, cash])
            )
        return out


CONFIG = [Sales()]
"""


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


def _ledger(tmp_path: Path, content: str = HELD) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _add(ledger: Path, *postings: str, date: str = "2026-03-01") -> tuple[int, str]:
    args = ["--file", str(ledger), "add", "transaction", "Sell", "--date", date]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(ledger.parent, *args)
    return result.returncode, " ".join((result.stdout + result.stderr).split())


@pytest.mark.parametrize(
    "others",
    [
        ["Assets:Cash 600 USD"],
        # The gains leg left for Beancount nets to zero: the sale is named, not the zero-net leg.
        ["Assets:Cash 600 USD", "Income:Gains"],
        # The gains leg stated leaves the price-only form unbalanced: the sale is named, not the residual.
        ["Assets:Cash 600 USD", "Income:Gains -100 USD"],
    ],
    ids=["no-gains-leg", "gains-leg-without-amount", "gains-leg-with-amount"],
)
def test_a_priced_sale_without_its_lot_is_refused_with_the_sale_form(tmp_path: Path, others: list[str]) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, "Assets:Broker -5 HOOL @ 120 USD", *others)

    assert code == 2, text
    said = WITH_GAINS if "Income:Gains" in others else SALE
    assert f"--posting 1 {said} Nothing was written." in text
    assert ZERO_NET not in text and "does not balance" not in text
    assert ledger.read_text() == HELD


def test_a_total_price_is_kept_as_a_total(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, "Assets:Broker -3 HOOL @@ 100 USD", "Assets:Cash 100 USD")

    assert code == 2, text
    assert "'Assets:Broker -3 HOOL {} @@ 100 USD' and an income account such as 'Income:Gains'" in text
    assert ledger.read_text() == HELD


def test_following_the_sale_form_books_the_gain_and_the_next_purchase(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    code, text = _add(ledger, "Assets:Broker -5 HOOL @ 120 USD", "Assets:Cash 600 USD")
    assert code == 2, text
    suggested = re.search(r"with a gains leg to balance: '([^']+)'", text)
    assert suggested is not None, text

    code, text = _add(ledger, suggested[1], "Assets:Cash 600 USD", "Income:Gains")
    assert code == 0, text
    report = _bea(tmp_path, "--file", str(ledger), "--json", "report", "capital-gains")
    assert report.returncode == 0, report.stderr
    data = json.loads(report.stdout)["data"]
    assert data["totals"]["one_year_or_less"] == {"USD": "100"}
    code, text = _add(ledger, "Assets:Broker 2 HOOL {130 USD}", "Assets:Cash -260 USD", date="2026-04-01")
    assert code == 0, text


@pytest.mark.parametrize("booking", ["FIFO", "LIFO", "HIFO", "AVERAGE", "STRICT_WITH_SIZE"])
def test_every_lot_matching_booking_method_refuses_it(tmp_path: Path, booking: str) -> None:
    content = OPENS.format(option=f'option "booking_method" "{booking}"', booking="")
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Broker -5 HOOL @ 120 USD", "Assets:Cash 600 USD")

    assert code == 2, text
    assert SALE in text
    assert ledger.read_text() == content


def test_strict_booking_among_several_lots_names_the_oldest_covering_lot(tmp_path: Path) -> None:
    content = HELD + '\n2026-01-08 * "Buy"\n  Assets:Broker  3 HOOL {110 USD}\n  Assets:Cash  -330 USD\n'
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Broker -5 HOOL @ 120 USD", "Assets:Cash 600 USD")

    assert code == 2, text
    suggested = re.search(r"with a gains leg to balance: '([^']+)'", text)
    assert suggested is not None, text
    assert suggested[1] == "Assets:Broker -5 HOOL {100 USD, 2026-01-02} @ 120 USD"
    code, text = _add(ledger, suggested[1], "Assets:Cash 600 USD", "Income:Gains")
    assert code == 0, text


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        # A currency exchange: nothing holds euros at cost.
        (HELD, ["Assets:Wallet -100 EUR @ 1.08 USD", "Assets:Cash 108 USD"]),
        # A deliberate short in an account that holds no lots of it.
        (HELD, ["Assets:Short -5 HOOL @ 120 USD", "Assets:Cash 600 USD"]),
        # NONE booking keeps mixed inventories on purpose, set for the ledger or the account.
        (OPENS.format(option='option "booking_method" "NONE"', booking=""), ["Assets:Broker -5 HOOL @ 120 USD"]),
        (OPENS.format(option="", booking=' "NONE"'), ["Assets:Broker -5 HOOL @ 120 USD"]),
        # Shares the account holds with no cost cover the sale, which reduces them as written.
        (
            HELD + '\n2026-01-05 * "Gift"\n  Assets:Broker  5 HOOL @ 100 USD\n  Income:Gains  -500 USD\n',
            ["Assets:Broker -5 HOOL @ 120 USD"],
        ),
    ],
    ids=["currency-exchange", "deliberate-short", "none-booking", "none-account-booking", "uncosted-holding"],
)
def test_a_price_only_leg_that_sells_no_lot_is_still_written(tmp_path: Path, content: str, postings: list[str]) -> None:
    ledger = _ledger(tmp_path, content)
    if len(postings) == 1:
        postings = [*postings, "Assets:Cash 600 USD"]

    code, text = _add(ledger, *postings)

    assert code == 0, text
    assert ledger.read_text() != content


def test_a_zero_net_exchange_is_still_refused_as_zero_net(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, "Assets:Wallet -100 EUR @ 1.08 USD", "Assets:Cash 108 USD", "Income:Gains")

    assert code == 2, text
    assert ZERO_NET in text
    assert ledger.read_text() == HELD


def test_bulk_rows_are_refused_per_row_and_partial_writes_the_rest(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    rows = tmp_path / "rows.json"
    fx = [
        {"account": "Assets:Wallet", "amount": "-100 EUR @ 1.08 USD"},
        {"account": "Assets:Cash", "amount": "108 USD"},
    ]
    rows.write_text(
        json.dumps(
            [
                {
                    "date": "2026-03-01",
                    "narration": "Sell",
                    "postings": [
                        {"account": "Assets:Broker", "amount": "-5 HOOL @ 120 USD"},
                        {"account": "Assets:Cash", "amount": "600 USD"},
                    ],
                },
                {
                    "date": "2026-03-02",
                    "narration": "Sell with gains",
                    "postings": [
                        {"account": "Assets:Broker", "amount": "-5 HOOL @ 120 USD"},
                        {"account": "Assets:Cash", "amount": "600 USD"},
                        {"account": "Income:Gains"},
                    ],
                },
                {"date": "2026-03-03", "narration": "FX zero-net", "postings": [*fx, {"account": "Income:Gains"}]},
                {"date": "2026-03-04", "narration": "FX", "postings": fx},
            ]
        )
    )

    whole = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows))
    text = " ".join((whole.stdout + whole.stderr).split())
    assert whole.returncode == 1, text
    assert "3 of 4 row(s) failed validation; nothing was written." in text
    assert ledger.read_text() == HELD

    partial = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows), "--partial")
    text = " ".join((partial.stdout + partial.stderr).split())
    assert partial.returncode == 1, text
    assert f"Row 1, postings.0: {SALE}" in text
    assert f"Row 2, postings.0: {WITH_GAINS}" in text
    assert f"Row 3: {ZERO_NET}" in text
    written = ledger.read_text()[len(HELD) :]
    assert '"FX"' in written
    assert "HOOL" not in written


def test_the_next_purchase_names_the_price_only_sale_already_written(tmp_path: Path) -> None:
    content = HELD + '\n2026-03-01 * "Sell"\n  Assets:Broker  -5 HOOL @ 120 USD\n  Assets:Cash  600 USD\n'
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Broker 2 HOOL {130 USD}", "Assets:Cash -260 USD", date="2026-04-01")

    assert code == 1, text
    assert "No position matches 2 HOOL {130 USD} in Assets:Broker" in text
    line = content.splitlines().index("  Assets:Broker  -5 HOOL @ 120 USD") + 1
    assert (
        f"The HOOL short with no cost comes from {ledger}:{line}, '{LEG}': a price alone booked a new short "
        f"beside the lot instead of reducing it. Rewrite that leg there, then retry. {HINT}"
    ) in text
    assert ledger.read_text() == content


def test_import_marks_a_price_only_sale_invalid(tmp_path: Path) -> None:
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


def test_ask_text_selling_a_lot_for_a_price_alone_is_refused(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    text = '2026-03-01 * "Sell"\n  Assets:Broker  -5 HOOL @ 120 USD\n  Assets:Cash  600 USD\n'

    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text, dry_run=True)

    assert str(refused.value) == f"Write rejected: {LEG} {TAIL} {HINT}"
    assert ledger.read_text() == HELD
