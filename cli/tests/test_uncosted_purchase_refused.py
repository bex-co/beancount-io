"""A purchase typed with a price but no cost, of shares held at cost, is refused with the purchase form (w1/440).

`5 HOOL @ 120 USD` beside a `10 HOOL {100 USD}` lot loads cleanly: Beancount
books it as 5 HOOL with no cost basis beside the lot. It was written with exit
0, `bea check` passed, `report holdings` left the 5 shares out of the basis,
and a `{}` sale of all 15 was refused "Not enough lots" with nothing naming
the purchase. The sale half is w1/437 (`test_uncosted_sale_refused.py`).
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
2026-01-01 open Expenses:Travel
2026-01-01 open Income:Gains USD

2026-01-02 * "Buy"
  Assets:Broker  10 HOOL {{100 USD}}
  Assets:Cash  -1000 USD

2026-01-03 * "Euros for the trip, kept at cost"
  Expenses:Travel  100 EUR {{1.10 USD}}
  Assets:Cash  -110 USD
"""
HELD = OPENS.format(option="", booking="")
LEG = "Assets:Broker 5 HOOL @ 120 USD"
TAIL = (
    "buys HOOL that Assets:Broker holds at cost for a price alone, which Beancount books as HOOL with no cost "
    "basis beside the lot: a sale at cost cannot reduce those units and no gain is booked on them."
)
HINT = "For a purchase, record the cost per unit: 'Assets:Broker 5 HOOL {120 USD}'."
PURCHASE = f"'{LEG}' {TAIL} {HINT}"

IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data


class Buys:
    name = "buys"

    def identify(self, filepath):
        return filepath.endswith("trades.txt")

    def account(self, filepath):
        return "Assets:Broker"

    def extract(self, filepath, existing):
        out = []
        for line, currency in enumerate(open(filepath).read().split(), start=1):
            meta = data.new_metadata(filepath, line)
            price = amount.Amount(Decimal("120"), "USD")
            bought = data.Posting("Assets:Broker", amount.Amount(Decimal("5"), currency), None, price, None, None)
            cash = data.Posting("Assets:Cash", amount.Amount(Decimal("-600"), "USD"), None, None, None, None)
            out.append(
                data.Transaction(meta, datetime.date(2026, 2, line), "*", None, f"Buy {currency}",
                                 data.EMPTY_SET, data.EMPTY_SET, [bought, cash])
            )
        return out


CONFIG = [Buys()]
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


def _add(ledger: Path, *postings: str, narration: str = "Buy more", date: str = "2026-02-01") -> tuple[int, str]:
    args = ["--file", str(ledger), "add", "transaction", narration, "--date", date]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(ledger.parent, *args)
    return result.returncode, " ".join((result.stdout + result.stderr).split())


@pytest.mark.parametrize(
    ("postings", "leg", "hint"),
    [
        (["Assets:Broker 5 HOOL @ 120 USD", "Assets:Cash -600 USD"], LEG, HINT),
        # The cash leg left for Beancount to infer changes nothing.
        (["Assets:Broker 5 HOOL @ 120 USD", "Assets:Cash"], LEG, HINT),
        # A total that divides exactly is the cost per unit.
        (["Assets:Broker 5 HOOL @@ 600 USD", "Assets:Cash -600 USD"], "Assets:Broker 5 HOOL @@ 600 USD", HINT),
        # One that does not stays a total cost, which a rounded per-unit cost would not balance.
        (
            ["Assets:Broker 3 HOOL @@ 100 USD", "Assets:Cash"],
            "Assets:Broker 3 HOOL @@ 100 USD",
            "For a purchase, record the total cost: 'Assets:Broker 3 HOOL {{100 USD}}'.",
        ),
        # A repeating quotient that multiplies back to the total within 28 digits still does not divide (w1/441).
        (
            ["Assets:Broker 12 HOOL @@ 1561 USD", "Assets:Cash"],
            "Assets:Broker 12 HOOL @@ 1561 USD",
            "For a purchase, record the total cost: 'Assets:Broker 12 HOOL {{1561 USD}}'.",
        ),
    ],
    ids=["explicit-cash", "inferred-cash", "total-price", "total-price-repeating", "total-price-rounds-back"],
)
def test_a_priced_purchase_without_its_cost_is_refused_with_the_purchase_form(
    tmp_path: Path, postings: list[str], leg: str, hint: str
) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, *postings)

    assert code == 2, text
    assert f"--posting 1 '{leg}' {TAIL} {hint} Nothing was written." in text
    assert ledger.read_text() == HELD


@pytest.mark.parametrize("booking", ["FIFO", "LIFO", "HIFO", "AVERAGE", "STRICT_WITH_SIZE"])
def test_every_lot_matching_booking_method_refuses_it(tmp_path: Path, booking: str) -> None:
    content = OPENS.format(option=f'option "booking_method" "{booking}"', booking="")
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, LEG, "Assets:Cash -600 USD")

    assert code == 2, text
    assert PURCHASE in text
    assert ledger.read_text() == content


def test_following_the_purchase_form_lets_the_whole_position_sell(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    code, text = _add(ledger, LEG, "Assets:Cash -600 USD")
    assert code == 2, text
    suggested = re.search(r"record the cost per unit: '([^']+)'", text)
    assert suggested is not None, text

    code, text = _add(ledger, suggested[1], "Assets:Cash -600 USD")
    assert code == 0, text
    holdings = _bea(tmp_path, "--file", str(ledger), "--json", "report", "holdings", "--allow-errors")
    assert holdings.returncode == 0, holdings.stderr
    assert json.loads(holdings.stdout)["data"]["cost_basis_complete"] is True
    sale = ["Assets:Broker -15 HOOL {} @ 130 USD", "Assets:Cash 1950 USD", "Income:Gains"]
    code, text = _add(ledger, *sale, narration="Sell", date="2026-03-01")
    assert code == 0, text
    report = _bea(tmp_path, "--file", str(ledger), "--json", "report", "capital-gains")
    assert report.returncode == 0, report.stderr
    assert json.loads(report.stdout)["data"]["totals"]["one_year_or_less"] == {"USD": "350"}


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        # A first purchase at a price: the account holds no lots of it.
        (HELD, ["Assets:Broker 5 GOOG @ 50 USD", "Assets:Cash -250 USD"]),
        # A currency exchange into the same account: nothing holds euros there at cost.
        (HELD, ["Assets:Broker 100 EUR @ 1.08 USD", "Assets:Cash -108 USD"]),
        # NONE booking keeps mixed inventories on purpose, set for the ledger or the account.
        (OPENS.format(option='option "booking_method" "NONE"', booking=""), [LEG, "Assets:Cash -600 USD"]),
        (OPENS.format(option="", booking=' "NONE"'), [LEG, "Assets:Cash -600 USD"]),
        # A foreign-currency expense is no purchase, even in an account holding the currency at cost.
        (HELD, ["Expenses:Travel 50 EUR @ 1.12 USD", "Assets:Cash -56 USD"]),
    ],
    ids=["first-purchase", "currency-exchange", "none-booking", "none-account-booking", "foreign-expense"],
)
def test_a_price_only_purchase_beside_no_lot_is_still_written(
    tmp_path: Path, content: str, postings: list[str]
) -> None:
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, *postings)

    assert code == 0, text
    assert ledger.read_text() != content


def test_bulk_rows_are_refused_per_row_and_partial_writes_the_rest(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    rows = tmp_path / "rows.json"
    rows.write_text(
        json.dumps(
            [
                {
                    "date": "2026-02-01",
                    "narration": "Buy more",
                    "postings": [
                        {"account": "Assets:Broker", "amount": "5 HOOL @ 120 USD"},
                        {"account": "Assets:Cash", "amount": "-600 USD"},
                    ],
                },
                {
                    "date": "2026-02-02",
                    "narration": "FX",
                    "postings": [
                        {"account": "Assets:Broker", "amount": "100 EUR @ 1.08 USD"},
                        {"account": "Assets:Cash", "amount": "-108 USD"},
                    ],
                },
            ]
        )
    )

    whole = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows))
    text = " ".join((whole.stdout + whole.stderr).split())
    assert whole.returncode == 1, text
    assert "1 of 2 row(s) failed validation; nothing was written." in text
    assert ledger.read_text() == HELD

    partial = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows), "--partial")
    text = " ".join((partial.stdout + partial.stderr).split())
    assert partial.returncode == 1, text
    assert f"Row 1, postings.0: {PURCHASE}" in text
    written = ledger.read_text()[len(HELD) :]
    assert '"FX"' in written
    assert "HOOL" not in written


def test_a_sale_the_lots_cannot_cover_names_the_price_only_purchase_already_written(tmp_path: Path) -> None:
    content = HELD + '\n2026-02-01 * "Buy more"\n  Assets:Broker  5 HOOL @ 120 USD\n  Assets:Cash  -600 USD\n'
    ledger = _ledger(tmp_path, content)

    sale = ["Assets:Broker -15 HOOL {} @ 130 USD", "Assets:Cash 1950 USD", "Income:Gains"]
    code, text = _add(ledger, *sale, narration="Sell", date="2026-03-01")

    assert code == 1, text
    assert 'Not enough lots to reduce "-15 HOOL {}"' in text
    line = content.splitlines().index("  Assets:Broker  5 HOOL @ 120 USD") + 1
    assert (
        f"The HOOL with no cost basis in Assets:Broker comes from {ledger}:{line}, '{LEG}': a price alone "
        f"recorded those units beside the lot, where a sale at cost cannot reduce them. Rewrite that leg "
        f"there, then retry. {HINT}"
    ) in text
    assert ledger.read_text() == content


def test_a_sale_the_lots_cannot_cover_with_no_uncosted_units_gets_no_pointer(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    sale = ["Assets:Broker -15 HOOL {} @ 130 USD", "Assets:Cash 1950 USD", "Income:Gains"]
    code, text = _add(ledger, *sale, narration="Sell", date="2026-03-01")

    assert code == 1, text
    assert 'Not enough lots to reduce "-15 HOOL {}"' in text
    assert "no cost basis" not in text


def test_import_marks_a_price_only_purchase_invalid(tmp_path: Path) -> None:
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
    assert PURCHASE in data["rows"][0]["reason"]

    applied = runner.invoke(app, [*args, "--apply"])
    assert applied.exit_code == 1, applied.output
    assert ledger.read_text() == HELD


def test_ask_text_buying_more_for_a_price_alone_is_refused(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    text = '2026-02-01 * "Buy more"\n  Assets:Broker  5 HOOL @ 120 USD\n  Assets:Cash  -600 USD\n'

    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text, dry_run=True)

    assert str(refused.value) == f"Write rejected: {LEG} {TAIL} {HINT}"
    assert ledger.read_text() == HELD
