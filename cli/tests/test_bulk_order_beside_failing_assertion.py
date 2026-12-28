"""An assertion the whole batch settles changes neither the rows' order nor whether they are accepted (w1/662).

The order search read a refusal's detail lines to tell a balance assertion the
rest of the batch may still meet from a row that does not book. A new advice
line on assertions that already fail made every part of such a batch read as
unbookable, so a LIFO sale took a share bought after it: 60.00 USD of losses
instead of 160.00, exit 0. A pad that a part of the batch leaves unused stopped
the search the same way.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding

BASE = """option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Assets:Stock HOOL "{method}"
2026-01-01 open Assets:New HOOL "LIFO"
2026-01-01 open Income:Gains USD
2026-01-01 open Income:Salary USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "Capital"
  Assets:Cash 800.00 USD
  Assets:Stock 2 HOOL {{100.00 USD}}
  Equity:Opening
"""


def _row(narration: str, *postings: tuple[str, str | None], date: str = "2026-02-01") -> dict[str, Any]:
    legs = [{"account": account, **({"amount": amount} if amount else {})} for account, amount in postings]
    return {"date": date, "narration": narration, "postings": legs}


def _sale(narration: str, units: int) -> dict[str, Any]:
    return _row(
        narration,
        ("Assets:Stock", f"-{units} HOOL {{}} @ 210.00 USD"),
        ("Assets:Cash", f"{units * 210}.00 USD"),
        ("Income:Gains", None),
    )


TRADES = [
    _sale("Sell 1", 1),
    _sale("Sell 5", 5),
    _row("Buy 6", ("Assets:Stock", "6 HOOL {200.00 USD}"), ("Assets:Cash", "-1200.00 USD")),
    _row("Salary", ("Assets:Cash", "50.00 USD"), ("Income:Salary", None), date="2026-02-10"),
]
PAIR = [
    _row("Cover", ("Assets:New", "4 HOOL {50.00 USD, 2026-02-01}"), ("Assets:Cash", "-200.00 USD")),
    _row("Short", ("Assets:New", "-6 HOOL {50.00 USD, 2026-02-01}"), ("Assets:Cash", "300.00 USD")),
]

both_modes = pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])


def _add(tmp_path: Path, ledger: str, rows: list[dict[str, Any]], *, partial: bool = False) -> tuple[list[str], str]:
    """The narrations in the order written, and the gains account's balance in the ledger that results."""
    book = tmp_path / "main.bean"
    book.write_text(ledger)
    assert adding.answer(book, "transactions", {"rows": rows, "partial": partial})["written"] == len(rows)
    entries, errors, _ = managed_load.load_file(book)
    assert errors == []
    gains = sum(
        posting.units.number
        for entry in entries
        for posting in getattr(entry, "postings", ())
        if posting.account == "Income:Gains"
    )
    added = book.read_text()[len(ledger) :].splitlines()
    return [line.split('"')[1] for line in added if line.startswith("2026")], str(gains)


@both_modes
@pytest.mark.parametrize("method", ["LIFO", "HIFO"])
def test_a_sale_keeps_its_lot_beside_an_assertion_the_batch_is_to_meet(
    tmp_path: Path, method: str, partial: bool
) -> None:
    base = BASE.format(method=method)
    plain = _add(tmp_path, base, TRADES, partial=partial)
    asserted = _add(tmp_path, base + "2026-03-01 balance Assets:Cash 910.00 USD\n", TRADES, partial=partial)

    assert asserted == plain == (["Sell 1", "Buy 6", "Sell 5", "Salary"], "-160.00")


@both_modes
def test_a_cover_above_its_short_is_written_beside_such_an_assertion(tmp_path: Path, partial: bool) -> None:
    ledger = BASE.format(method="LIFO") + "2026-03-01 balance Assets:Cash 900.00 USD\n"

    assert _add(tmp_path, ledger, PAIR, partial=partial)[0] == ["Short", "Cover"]


@both_modes
def test_a_row_that_alone_leaves_a_pad_unused_does_not_stop_the_search(tmp_path: Path, partial: bool) -> None:
    """The short alone brings cash to the asserted 1100.00 USD; the ledger and the whole batch need the pad."""
    ledger = (
        BASE.format(method="LIFO")
        + "2026-01-03 pad Assets:Cash Equity:Opening\n2026-03-01 balance Assets:Cash 1100.00 USD\n"
    )

    assert _add(tmp_path, ledger, PAIR, partial=partial)[0] == ["Short", "Cover"]


def test_a_gain_asserted_from_the_other_lot_is_still_met(tmp_path: Path) -> None:
    """The ledger says which lot the sale took, so the order that books that gain is written."""
    ledger = BASE.format(method="LIFO") + "2026-03-01 balance Income:Gains -60.00 USD\n"

    assert _add(tmp_path, ledger, TRADES) == (["Buy 6", "Sell 1", "Sell 5", "Salary"], "-60.00")


@both_modes
@pytest.mark.parametrize("rows", [TRADES, PAIR], ids=["trades", "pair"])
def test_a_batch_that_leaves_the_assertion_failing_is_refused_with_what_it_would_read(
    tmp_path: Path, rows: list[dict[str, Any]], partial: bool
) -> None:
    book = tmp_path / "main.bean"
    ledger = BASE.format(method="LIFO") + "2026-03-01 balance Assets:Cash 5000.00 USD\n"
    book.write_text(ledger)

    with pytest.raises(protocol.LedgerError) as refused:
        adding.answer(book, "transactions", {"rows": rows, "partial": partial})

    assert book.read_text() == ledger
    assert "The ledger already has 1 error(s)" in str(refused.value)
    assert any(line.startswith("With the proposed write (not written)") for line in refused.value.details)


def test_a_failing_assertion_costs_no_load_per_row(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    loads: list[Any] = []
    real = managed_load.load_file
    monkeypatch.setattr(managed_load, "load_file", lambda *args, **kw: loads.append(args) or real(*args, **kw))

    def spent(count: int) -> int:
        paid = [
            _row(f"Pay {n}", ("Assets:Cash", "1.00 USD"), ("Income:Salary", None), date=f"2026-02-{n % 20 + 2:02d}")
            for n in range(count)
        ]
        ledger = BASE.format(method="LIFO") + f"2026-03-01 balance Assets:Cash {910 + count}.00 USD\n"
        loads.clear()
        order, _ = _add(tmp_path, ledger, [*TRADES, *paid])
        assert order[:3] == ["Sell 1", "Buy 6", "Sell 5"]
        return len(loads)

    assert spent(4) == spent(40)
