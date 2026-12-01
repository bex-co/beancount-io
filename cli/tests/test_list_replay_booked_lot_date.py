"""A listing leaves open a lot date booking supplied (w1/406).

A purchase written `3 HOOL {100.00 USD}` leaves its acquisition date to
booking, which dates the lot with the transaction. `list transaction --json`
reported that date as if the ledger wrote it, so copying last month's
purchase to a new date wrote `{100.00 USD, <last month>}`: exit 0, `bea check`
clean, the two buys merged into one lot, and `report capital-gains` called the
newer shares long-term. JSON now reports such a date as null, as
`add transaction --json` does. A date the line writes, and the date of a lot
a posting reduces, are still listed: they select the lot.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
OPENS = """option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker
2025-01-01 open Equity:Opening USD
2025-01-01 open Income:Gains USD

2025-01-01 * "Start"
  Assets:Cash  5000.00 USD
  Equity:Opening
"""
PURCHASE = """
2025-01-02 * "Monthly buy" #dca
  Assets:Broker  3 HOOL {100.00 USD}
  Assets:Cash   -300.00 USD
"""
SALE = """
2026-01-20 * "Sell"
  Assets:Broker  -6 HOOL {} @ 150.00 USD
  Assets:Cash  900.00 USD
  Income:Gains
"""
LOTS = "SELECT cost_date, sum(number) WHERE account = 'Assets:Broker' GROUP BY cost_date ORDER BY cost_date"


def _bea(tmp_path: Path, book: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
        COLUMNS="200",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", "-f", str(book), *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


def _data(result: subprocess.CompletedProcess[str]) -> Any:
    assert result.returncode == 0, result.stderr or result.stdout
    return json.loads(result.stdout)["data"]


def _listed(tmp_path: Path, book: Path, *args: str) -> list[Any]:
    return list(_data(_bea(tmp_path, book, "--json", "list", "transaction", "--sort", "oldest", *args)))


def _cost_dates(rows: list[Any]) -> list[tuple[str, list[str | None]]]:
    return [(row["narration"], [p["cost"]["date"] for p in row["postings"] if p["cost"]]) for row in rows]


def _replay(tmp_path: Path, book: Path, rows: list[Any]) -> None:
    payload = tmp_path / "rows.json"
    payload.write_text(json.dumps(rows))
    added = _data(_bea(tmp_path, book, "--json", "add", "transactions", "--from", str(payload)))
    assert added["written"] == len(rows)


def _lots(tmp_path: Path, book: Path) -> list[Any]:
    return [list(row) for row in _data(_bea(tmp_path, book, "--json", "query", LOTS))["rows"]]


def test_purchase_replayed_to_a_new_date_opens_its_own_lot(tmp_path: Path) -> None:
    book = tmp_path / "main.bean"
    book.write_text(OPENS + PURCHASE)
    rows = _listed(tmp_path, book, "--search", "Monthly buy")
    assert rows[0]["postings"][0]["cost"] == {
        "number": "100.00",
        "number_total": None,
        "currency": "USD",
        "date": None,
        "label": None,
    }
    _replay(tmp_path, book, [{**row, "date": "2025-02-03"} for row in rows])

    replayed = book.read_text().split('2025-02-03 * "Monthly buy"', 1)[1]
    assert "3 HOOL {100.00 USD}" in replayed
    assert "2025-01-02" not in replayed
    assert _lots(tmp_path, book) == [["2025-01-02", "3"], ["2025-02-03", "3"]]

    with book.open("a") as ledger:
        ledger.write(SALE)
    assert _bea(tmp_path, book, "check").returncode == 0
    gains = _data(_bea(tmp_path, book, "--json", "report", "capital-gains"))
    assert [(row["acquired"], row["held_days"]) for row in gains["rows"]] == [("2025-01-02", 383), ("2025-02-03", 351)]
    assert gains["totals"]["one_year_or_less"] == {"USD": "150.00"}
    assert gains["totals"]["more_than_one_year"] == {"USD": "150.00"}


def test_unedited_replay_books_the_same_lot(tmp_path: Path) -> None:
    book = tmp_path / "main.bean"
    book.write_text(OPENS + PURCHASE)
    rows = _listed(tmp_path, book, "--search", "Monthly buy")
    _replay(tmp_path, book, rows)
    assert _bea(tmp_path, book, "check").returncode == 0
    assert _lots(tmp_path, book) == [["2025-01-02", "6"]]


def test_total_cost_purchase_replayed_to_a_new_date_opens_its_own_lot(tmp_path: Path) -> None:
    book = tmp_path / "main.bean"
    book.write_text(OPENS + PURCHASE.replace("{100.00 USD}", "{{100.00 USD}}").replace("-300.00", "-100.00"))
    rows = _listed(tmp_path, book, "--search", "Monthly buy")
    assert _cost_dates(rows) == [("Monthly buy", [None])]
    _replay(tmp_path, book, [{**row, "date": "2025-02-03"} for row in rows])
    assert [lot[0] for lot in _lots(tmp_path, book)] == ["2025-01-02", "2025-02-03"]


def test_written_dates_and_reduced_lots_keep_their_dates(tmp_path: Path) -> None:
    # LIFO, so the same-day sale reduces the lot bought that day: its booked
    # date equals the transaction's, but it selects the lot sold.
    book = tmp_path / "main.bean"
    source = OPENS.replace("open Assets:Broker\n", 'open Assets:Broker HOOL "LIFO"\n') + (
        """
2025-01-01 * "Transfer in"
  Assets:Broker  3 HOOL {100.00 USD, 2024-06-01}
  Equity:Opening

2025-01-02 * "Buy"
  Assets:Broker  2 HOOL {100.00 USD}
  Assets:Cash   -200.00 USD

2025-01-02 * "Same-day sale"
  Assets:Broker  -2 HOOL {} @ 110.00 USD
  Assets:Cash  220.00 USD
  Income:Gains

2025-03-01 * "Sale"
  Assets:Broker  -3 HOOL {} @ 120.00 USD
  Assets:Cash  360.00 USD
  Income:Gains
"""
    )
    book.write_text(source)
    expected = [
        ("Transfer in", ["2024-06-01"]),
        ("Buy", [None]),
        ("Same-day sale", ["2025-01-02"]),
        ("Sale", ["2024-06-01"]),
    ]
    assert _cost_dates(_listed(tmp_path, book, "--account", "Broker")) == expected
    # Walked newest first, the answer is the same: what a posting reduces is
    # read in booking order.
    newest = _data(_bea(tmp_path, book, "--json", "list", "transaction", "--account", "Broker", "--sort", "newest"))
    assert _cost_dates(list(newest)) == expected[::-1]

    # Both sales replay against the lots they reduced.
    copy = tmp_path / "copy.bean"
    copy.write_text(source.split('\n2025-01-02 * "Same-day sale"', 1)[0])
    _replay(tmp_path, copy, _listed(tmp_path, book, "--search", "sale"))
    assert _bea(tmp_path, copy, "check").returncode == 0
    assert _lots(tmp_path, copy) == _lots(tmp_path, book)


def test_a_short_sale_opens_a_lot_and_its_cover_reduces_it(tmp_path: Path) -> None:
    book = tmp_path / "main.bean"
    book.write_text(
        OPENS
        + """
2025-01-02 * "Short"
  Assets:Broker  -3 HOOL {100.00 USD}
  Assets:Cash  300.00 USD

2025-01-02 * "Cover"
  Assets:Broker  3 HOOL {} @ 90.00 USD
  Assets:Cash  -270.00 USD
  Income:Gains
"""
    )
    assert _cost_dates(_listed(tmp_path, book, "--account", "Broker")) == [("Short", [None]), ("Cover", ["2025-01-02"])]


def test_table_and_details_keep_the_booked_date(tmp_path: Path) -> None:
    book = tmp_path / "main.bean"
    book.write_text(OPENS + PURCHASE)
    table = _bea(tmp_path, book, "list", "transaction", "--search", "Monthly buy")
    assert table.returncode == 0, table.stderr
    assert "3 HOOL {100.00 USD, 2025-01-02}" in table.stdout
    details = _bea(tmp_path, book, "list", "transaction", "--search", "Monthly buy", "--details")
    assert details.returncode == 0, details.stderr
    assert "3 HOOL {100.00 USD, 2025-01-02}" in details.stdout
    assert "date_left_open" not in json.dumps(_listed(tmp_path, book))
