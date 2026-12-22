"""Ordering one day's purchase and sale loads the ledger no more often for rows on other days (w1/660).

A sale listed above its same-day purchase, in an account already holding some
of the stock, sent the whole batch through a search that loaded the ledger once
per row: over a minute for 800 rows, and as long for a typo beside such a pair,
which no order can fix.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding

LEDGER = """2015-01-01 open Assets:Cash
2015-01-01 open Assets:Broker
2015-01-01 open Expenses:Food
"""


def _trade(date: str, amount: str, cash: str) -> dict[str, Any]:
    return {
        "date": date,
        "postings": [{"account": "Assets:Broker", "amount": amount}, {"account": "Assets:Cash", "amount": cash}],
    }


SALE = _trade("2016-07-25", "-2 VTI {106.00 USD}", "212.00 USD")
BUY = _trade("2016-07-25", "4 VTI {106.00 USD}", "-424.00 USD")
OLD = _trade("2015-06-01", "1 VTI {90.00 USD}", "-90.00 USD")
UNOPENED = {
    "date": "2016-03-05",
    "postings": [{"account": "Expenses:Nope", "amount": "5 USD"}, {"account": "Assets:Cash"}],
}
UNBALANCED = _trade("2016-03-05", "1 VTI {95.00 USD}", "-59.00 USD")


def _food(count: int) -> list[dict[str, Any]]:
    return [
        {
            "date": f"2016-{'01' if n % 2 else '09'}-{n % 28 + 1:02d}",
            "postings": [{"account": "Expenses:Food", "amount": f"{n + 1}.00 USD"}, {"account": "Assets:Cash"}],
        }
        for n in range(count)
    ]


@pytest.fixture
def loads(monkeypatch: pytest.MonkeyPatch) -> list[Path]:
    seen: list[Path] = []
    real = managed_load.load_file

    def counting(path: Any, *args: Any, **kwargs: Any) -> Any:
        seen.append(Path(path))
        return real(path, *args, **kwargs)

    monkeypatch.setattr(managed_load, "load_file", counting)
    return seen


def _add(
    tmp_path: Path, loads: list[Path], rows: list[dict[str, Any]], *, partial: bool, ledger: str = LEDGER
) -> tuple[int, str, dict[str, Any]]:
    """Loads spent, the ledger's text afterwards, and the answer or the refusal's result."""
    book = tmp_path / "main.bean"
    book.write_text(ledger)
    loads.clear()
    try:
        answer = adding.answer(book, "transactions", {"rows": rows, "partial": partial})
    except protocol.LedgerError as refused:
        answer = refused.result or {}
    return len(loads), book.read_text(), answer


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
def test_a_sale_above_its_purchase_costs_the_same_loads_among_more_rows(
    tmp_path: Path, loads: list[Path], partial: bool
) -> None:
    few, _, _ = _add(tmp_path, loads, [SALE, BUY, *_food(4), OLD], partial=partial)
    many, text, answer = _add(tmp_path, loads, [SALE, BUY, *_food(60), OLD], partial=partial)

    assert answer["written"] == 63
    assert text.index("4 VTI {106.00 USD}") < text.index("-2 VTI {106.00 USD}")
    assert many == few <= 12


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
@pytest.mark.parametrize("typo", [UNOPENED, UNBALANCED], ids=["unopened", "unbalanced"])
@pytest.mark.parametrize("pair", [[SALE, BUY], [BUY, SALE]], ids=["sale-first", "purchase-first"])
def test_a_typo_beside_the_pair_costs_the_same_loads_among_more_rows(
    tmp_path: Path, loads: list[Path], pair: list[dict[str, Any]], typo: dict[str, Any], partial: bool
) -> None:
    few, _, _ = _add(tmp_path, loads, [*pair, typo, *_food(4), OLD], partial=partial)
    many, text, answer = _add(tmp_path, loads, [*pair, typo, *_food(60), OLD], partial=partial)

    assert 2 in answer["rejected_rows"]
    assert (text == LEDGER) is not partial
    assert many == few <= 8


def test_a_row_an_existing_later_sale_depends_on_is_still_judged_by_itself(tmp_path: Path, loads: list[Path]) -> None:
    """The whole batch loads in input order here; its first row alone breaks the ledger's own 2017 sale."""
    ledger = (
        LEDGER.replace("Assets:Broker", 'Assets:Broker VTI "LIFO"')
        + """2015-02-01 * "Held"
  Assets:Broker  5 VTI {80.00 USD}
  Assets:Cash  -400.00 USD
2017-01-01 * "Existing sale"
  Assets:Broker  -5 VTI {}
  Assets:Cash
"""
    )
    sale = {
        "date": "2016-02-01",
        "postings": [{"account": "Assets:Broker", "amount": "-2 VTI {}"}, {"account": "Assets:Cash"}],
    }
    buy = _trade("2016-02-01", "2 VTI {85.00 USD}", "-170.00 USD")

    _, text, answer = _add(tmp_path, loads, [SALE, BUY, sale, buy], partial=False, ledger=ledger)

    assert answer["written"] == 4
    assert text.index("2 VTI {85.00 USD}") < text.index("-2 VTI {}")
