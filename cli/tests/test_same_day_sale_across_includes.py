"""A sale written ahead of that day's purchase in another file is refused (w1/402).

Beancount orders one day's transactions by line number alone, whichever file
holds them. `bea add` writes to the root unless `--into` names an include, and
most ledgers keep a short root of options and `include` lines, so a sale
appended at line 5 of `main.bean` booked before a purchase made the same day at
line 5 of `2026.bean`. A full sale opened a short that the purchase covered:
exit 0, a passing check, and a capital-gains report that listed no sale and
asked for a price on the purchase. A partial sale broke the purchase instead,
blaming its line, and `{}` failed with a bare "Too many missing numbers".
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import pytest

from bea_engine.ledger import adding
from bea_engine.ledger.models import WRITE_INPUT, TransactionDirective
from tests.test_import_source_facts import _bea

ROOT = 'option "operating_currency" "USD"\ninclude "accounts.bean"\ninclude "2026.bean"\n'
ACCOUNTS = """2026-01-01 open Assets:Cash USD
2026-01-01 open Assets:Broker
2026-01-01 open Income:Gains USD
2026-01-01 open Equity:Opening
"""
FUND = """2026-01-02 * "Fund"
  Assets:Cash  10000 USD
  Equity:Opening
"""
BUY = """2026-03-10 * "Buy HOOL"
  Assets:Broker  10 HOOL {100 USD}
  Assets:Cash
"""
JANUARY = """2026-01-15 * "Buy HOOL in January"
  Assets:Broker  10 HOOL {90 USD}
  Assets:Cash
"""
#: Each sale with the quantity and gain it realizes once it books after the purchase.
SALES = {
    "full": (["Assets:Broker -10 HOOL {100 USD} @ 110 USD", "Assets:Cash 1100 USD", "Income:Gains"], "10", "100"),
    "partial": (["Assets:Broker -4 HOOL {100 USD} @ 110 USD", "Assets:Cash 440 USD", "Income:Gains"], "4", "40"),
    "open-lot": (["Assets:Broker -10 HOOL {} @ 110 USD", "Assets:Cash 1100 USD", "Income:Gains"], "10", "100"),
}
REMEDY = "Append it after that purchase: rerun with --into 2026.bean."


def _ledger(tmp_path: Path, year: str = FUND + "\n" + BUY) -> dict[str, bytes]:
    (tmp_path / "main.bean").write_text(ROOT)
    (tmp_path / "accounts.bean").write_text(ACCOUNTS)
    (tmp_path / "2026.bean").write_text(year)
    return _files(tmp_path)


def _files(tmp_path: Path) -> dict[str, bytes]:
    return {path.name: path.read_bytes() for path in sorted(tmp_path.glob("*.bean"))}


def _sell(
    tmp_path: Path, postings: list[str], *flags: str, date: str = "2026-03-10"
) -> subprocess.CompletedProcess[str]:
    legs = [part for posting in postings for part in ("-p", posting)]
    return _bea(tmp_path, "add", "transaction", "--date", date, "Sell HOOL", *legs, *flags)


def _refusal(result: subprocess.CompletedProcess[str]) -> dict[str, Any]:
    assert result.returncode == 1, result.stdout + result.stderr
    return json.loads(result.stderr)["error"]  # type: ignore[no-any-return]


def _early_sale(tmp_path: Path, error: dict[str, Any], purchase: str = "2026.bean:5") -> None:
    assert error["message"] == (
        "A sale would book before a purchase made the same day in another file; nothing was written."
    )
    detail = " ".join(error["details"])
    # The sale was not written, so no line is given for it (w1/767).
    assert "The sale of HOOL from Assets:Broker on 2026-03-10 would book ahead of that day's purchase" in detail
    assert f"ahead of that day's purchase at {tmp_path / purchase}." in detail
    assert f"{tmp_path / 'main.bean'}:" not in detail
    assert REMEDY in detail


def _sales(tmp_path: Path) -> list[tuple[str, str, str, str]]:
    report = _bea(tmp_path, "report", "capital-gains")
    assert report.returncode == 0, report.stderr
    data = json.loads(report.stdout)["data"]
    assert data["unpriced_reductions"] == []
    return [(row["account"], row["sold"], row["quantity"]["number"], row["gain"]["number"]) for row in data["rows"]]


@pytest.mark.parametrize("sale", SALES)
def test_a_sale_ahead_of_a_same_day_purchase_in_an_include_is_refused(tmp_path: Path, sale: str) -> None:
    before = _ledger(tmp_path)

    error = _refusal(_sell(tmp_path, SALES[sale][0]))

    _early_sale(tmp_path, error)
    assert _files(tmp_path) == before


@pytest.mark.parametrize("sale", SALES)
def test_the_remedy_books_the_sale_against_the_purchase(tmp_path: Path, sale: str) -> None:
    _ledger(tmp_path)
    postings, quantity, gain = SALES[sale]

    added = _sell(tmp_path, postings, "--into", "2026.bean")

    assert added.returncode == 0, added.stderr
    assert (tmp_path / "main.bean").read_text() == ROOT
    assert _bea(tmp_path, "check").returncode == 0
    assert _sales(tmp_path) == [("Assets:Broker", "2026-03-10", quantity, gain)]


def test_one_file_appends_the_sale_after_the_purchase(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text('option "operating_currency" "USD"\n' + ACCOUNTS + FUND + BUY)

    added = _sell(tmp_path, SALES["full"][0])

    assert added.returncode == 0, added.stderr
    assert _sales(tmp_path) == [("Assets:Broker", "2026-03-10", "10", "100")]


def test_a_sale_the_next_day_is_written_to_the_root(tmp_path: Path) -> None:
    _ledger(tmp_path)

    added = _sell(tmp_path, SALES["partial"][0], date="2026-03-11")

    assert added.returncode == 0, added.stderr
    assert "Sell HOOL" in (tmp_path / "main.bean").read_text()
    assert _sales(tmp_path) == [("Assets:Broker", "2026-03-11", "4", "40")]


def test_a_sale_an_earlier_lot_covers_is_written_where_it_lands(tmp_path: Path) -> None:
    """A sale the holdings ahead of it cover books the same wherever it lands, so it is not refused (w5/730)."""
    _ledger(tmp_path, FUND + "\n" + JANUARY + "\n" + BUY)

    added = _sell(tmp_path, SALES["open-lot"][0])

    assert added.returncode == 0, added.stderr
    assert "Sell HOOL" in (tmp_path / "main.bean").read_text()
    # STRICT `{}` takes the only lot held at that line, the January one.
    assert _sales(tmp_path) == [("Assets:Broker", "2026-03-10", "10", "200")]


def test_a_sale_naming_the_later_lot_is_refused_though_another_lot_is_held(tmp_path: Path) -> None:
    before = _ledger(tmp_path, FUND + "\n" + JANUARY + "\n" + BUY)

    error = _refusal(
        _sell(tmp_path, ["Assets:Broker -5 HOOL {100 USD} @ 110 USD", "Assets:Cash 550 USD", "Income:Gains"])
    )

    _early_sale(tmp_path, error, purchase="2026.bean:9")
    assert _files(tmp_path) == before


def test_a_purchase_of_another_lot_offers_no_remedy(tmp_path: Path) -> None:
    """The same-day purchase at 100 USD cannot fill a sale of the 90 USD lot, so Beancount's refusal stands."""
    before = _ledger(tmp_path, FUND + "\n" + JANUARY + "\n" + BUY)

    error = _refusal(
        _sell(tmp_path, ["Assets:Broker -15 HOOL {90 USD} @ 110 USD", "Assets:Cash 1650 USD", "Income:Gains"])
    )

    assert "Not enough lots to reduce" in " ".join(error["details"])
    assert "--into" not in " ".join(error["details"])
    assert _files(tmp_path) == before


def test_a_purchase_in_the_root_is_named_for_a_sale_into_an_include(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(ROOT.replace("2026.bean", "trades.bean") + "\n" + FUND + "\n" + BUY)
    (tmp_path / "accounts.bean").write_text(ACCOUNTS)
    (tmp_path / "trades.bean").write_text("")
    before = _files(tmp_path)

    error = _refusal(_sell(tmp_path, SALES["full"][0], "--into", "trades.bean"))

    assert f"ahead of that day's purchase at {tmp_path / 'main.bean'}:9." in " ".join(error["details"])
    assert error["details"][-1] == "Append it after that purchase: rerun with --into main.bean."
    assert _files(tmp_path) == before
    assert _sell(tmp_path, SALES["full"][0], "--into", "main.bean").returncode == 0
    assert _sales(tmp_path) == [("Assets:Broker", "2026-03-10", "10", "100")]


ROW = {
    "date": "2026-03-10",
    "narration": "Sell HOOL",
    "postings": [
        {
            "account": "Assets:Broker",
            "units": {"number": "-10", "currency": "HOOL"},
            "cost": {"number": "100", "currency": "USD"},
            "price": {"number": "110", "currency": "USD"},
        },
        {"account": "Assets:Cash", "amount": "1100 USD"},
        {"account": "Income:Gains"},
    ],
}
REBUY = {
    "date": "2026-03-10",
    "narration": "Buy more HOOL",
    "postings": [
        {
            "account": "Assets:Broker",
            "units": {"number": "10", "currency": "HOOL"},
            "cost": {"number": "100", "currency": "USD"},
        },
        {"account": "Assets:Cash", "amount": "-1000 USD"},
    ],
}


@pytest.mark.parametrize("flags", [[], ["--partial"]], ids=["atomic", "partial"])
def test_a_bulk_row_ahead_of_a_same_day_purchase_is_rejected(tmp_path: Path, flags: list[str]) -> None:
    before = _ledger(tmp_path)
    (tmp_path / "rows.json").write_text(json.dumps([ROW]))

    error = _refusal(_bea(tmp_path, "add", "transactions", "--from", "rows.json", *flags))

    assert error["details"][0].startswith("Row 1: Proposed append (not written): ")
    assert REMEDY in error["details"][0]
    assert error["result"]["written"] == 0
    if flags:
        assert error["result"]["rejected_rows"] == [0]
    assert _files(tmp_path) == before
    added = _bea(tmp_path, "add", "transactions", "--from", "rows.json", "--into", "2026.bean", *flags)
    assert added.returncode == 0, added.stderr
    assert _sales(tmp_path) == [("Assets:Broker", "2026-03-10", "10", "100")]


def test_a_batch_sale_moves_after_its_own_purchase_when_the_ledger_buys_later(tmp_path: Path) -> None:
    """A same-day purchase in another file that sorts after the rows holds nothing for their sales."""
    _ledger(tmp_path)
    valid = [
        (index, TransactionDirective.model_validate(row, context=WRITE_INPUT)) for index, row in enumerate([ROW, REBUY])
    ]

    assert [index for index, _ in adding._same_day_purchases_first(valid, file=tmp_path / "main.bean")] == [1, 0]
    # Written into the purchase's own file, the rows follow it and the sale already books.
    into = Path("2026.bean")
    assert [index for index, _ in adding._same_day_purchases_first(valid, file=tmp_path / "main.bean", into=into)] == [
        0,
        1,
    ]
    (tmp_path / "rows.json").write_text(json.dumps([ROW, REBUY]))

    added = _bea(tmp_path, "add", "transactions", "--from", "rows.json")

    assert added.returncode == 0, added.stderr
    text = (tmp_path / "main.bean").read_text()
    assert text.index('"Buy more HOOL"') < text.index('"Sell HOOL"'), text
    assert _sales(tmp_path) == [("Assets:Broker", "2026-03-10", "10", "100")]


IMPORTER = """import datetime
from decimal import Decimal
from beancount.core import data
from beancount.core.amount import Amount
from beancount.core.position import CostSpec

class Fills:
    def identify(self, path): return path.endswith(".fills")
    def account(self, path): return "Assets:Broker"
    def extract(self, path, existing):
        cost = CostSpec(Decimal("100"), None, "USD", None, None, False)
        price = Amount(Decimal("110"), "USD")
        return [data.Transaction(data.new_metadata(path, 1), datetime.date(2026, 3, 10), "*", None, "Sell HOOL",
            frozenset(), frozenset(), [
            data.Posting("Assets:Broker", Amount(Decimal("-10"), "HOOL"), cost, price, None, None),
            data.Posting("Assets:Cash", Amount(Decimal("1100"), "USD"), None, None, None, None),
            data.Posting("Income:Gains", None, None, None, None, None)])]

CONFIG = [Fills()]
"""


def test_an_imported_sale_ahead_of_a_same_day_purchase_is_refused(tmp_path: Path) -> None:
    before = _ledger(tmp_path)
    (tmp_path / "importers.py").write_text(IMPORTER)
    (tmp_path / "day.fills").write_text("fills\n")

    error = _refusal(_bea(tmp_path, "import", "day.fills", "--config", "importers.py", "--apply"))

    assert error["message"] == "Import would leave the ledger invalid; nothing was written."
    assert REMEDY in error["details"][0]
    assert _files(tmp_path) == before
    applied = _bea(tmp_path, "import", "day.fills", "--config", "importers.py", "--apply", "--into", "2026.bean")
    assert applied.returncode == 0, applied.stderr
    assert _sales(tmp_path) == [("Assets:Broker", "2026-03-10", "10", "100")]
