"""`bea ask`'s query tool shows the model the digits `bea query` shows a person (w1/675).

The tool read the engine's exact JSON rows, so three shares bought for
`{{1000.00 USD}}` cost `999.9999999999999999999999999 USD` in the text the
model answers from and `1000.00 USD` in the table. The engine now sizes the
tool's typed rows with the table's own renderers (`--display-digits`). Every
expectation here comes from the real engine; no model is involved.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from bea_engine import protocol, query
from tests.test_ask_result_shape import query_tool
from tests.test_query_result_precision import CONVERTED, IN_BTC, QUOTED

LOTS = """option "operating_currency" "USD"
2025-01-01 open Assets:Bank USD
2025-01-01 open Assets:Broker "FIFO"
2025-01-01 open Expenses:Food
2025-01-01 open Equity:Opening
2025-01-02 * "Opening"
  Assets:Bank 10000.00 USD
  Equity:Opening
2025-01-03 * "Buy three"
  Assets:Broker 3 AAA {{1000.00 USD}}
  Assets:Bank
2025-02-03 * "Cafe" "Lunch"
  Expenses:Food 12.50 USD
  Assets:Bank
2025-02-04 * "Shop" "Mug"
  Expenses:Food 8.00 USD
  Assets:Bank
"""

COST = "SELECT account, sum(cost(position)) AS cost WHERE account ~ '^Assets' GROUP BY account ORDER BY account"


@pytest.fixture
def lots(tmp_path: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(LOTS, encoding="utf-8")
    return path


def _data_lines(file: Path, statement: str) -> list[str]:
    """The tool's rows, below its row count and column names."""
    return query_tool(file)(statement).splitlines()[2:]


def _table_lines(file: Path, statement: str) -> list[str]:
    """The text table's rows with their padding collapsed."""
    text = query.text_answer(file, statement)["text"]
    return [" ".join(line.split()) for line in text.splitlines()[2:]]


@pytest.mark.parametrize(
    ("statement", "expected"),
    [
        (COST, ["Assets:Bank | 8979.50 USD", "Assets:Broker | 1000.00 USD"]),
        ("SELECT cost_number WHERE account ~ 'Broker'", ["333.33"]),
        ("SELECT sum(number * cost_number) AS n WHERE account ~ 'Broker'", ["1000.00"]),
        ("SELECT cost(position) AS c WHERE account ~ 'Broker'", ["1000.00 USD"]),
        ("SELECT position WHERE account ~ 'Broker'", ["3 AAA {333.33 USD (2025-01-03)}"]),
        ("SELECT sum(position) AS p WHERE account ~ 'Broker'", ["3 AAA {333.33 USD (2025-01-03)}"]),
    ],
    ids=["inventory", "number", "summed-number", "amount", "position-cost", "inventory-cost"],
)
def test_the_tool_shows_a_quotient_at_the_ledgers_digits(lots: Path, statement: str, expected: list[str]) -> None:
    assert _data_lines(lots, statement) == expected


@pytest.mark.parametrize("statement", [COST, "SELECT cost_number WHERE account ~ 'Broker'"])
def test_the_tools_figures_are_the_text_tables(lots: Path, statement: str) -> None:
    assert [line.replace(" | ", " ") for line in _data_lines(lots, statement)] == _table_lines(lots, statement)


def test_a_small_converted_amount_keeps_its_digits(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(QUOTED, encoding="utf-8")

    assert _data_lines(ledger, CONVERTED) == [
        "Expenses:Food | 25.00 USD | 23.03 EUR | 0.00026 BTC",
        "Expenses:Rent | 1800.00 USD | 1657.92 EUR | 0.01895 BTC",
    ]
    assert _data_lines(ledger, IN_BTC.format("Rent")) == ["Expenses:Rent | 0.019 BTC"]


def test_an_empty_inventory_is_still_a_zero_with_its_footnote(lots: Path) -> None:
    zero, footnote = _data_lines(lots, "SELECT sum(position) AS total WHERE currency = 'USD' AND date < 2025-01-03")

    assert zero == "0"
    assert "empty inventory" in footnote


def test_a_total_that_cancels_a_quotient_reads_zero_without_a_sign(lots: Path) -> None:
    """The residue is no loss: the table prints `0.00 USD` for it too."""
    # Written, not inferred: an inferred leg repeats the residue and cancels it.
    lots.write_text(
        LOTS.replace("{{1000.00 USD}}\n  Assets:Bank\n", "{{1000.00 USD}}\n  Assets:Bank -1000.00 USD\n"),
        encoding="utf-8",
    )
    statement = "SELECT sum(weight) AS total WHERE date = 2025-01-03"
    exact = query.rows_answer(lots, statement)["rows"][0][0][0]["units"]["number"]

    assert exact not in ("0", "0.00")
    assert _data_lines(lots, statement) == _table_lines(lots, statement) == ["0.00 USD"]


def test_the_engines_json_rows_stay_exact_without_the_option(lots: Path) -> None:
    exact = query.rows_answer(lots, COST)
    shown = query.rows_answer(lots, COST, display_digits=True)

    assert [row[1][0]["units"]["number"] for row in exact["rows"]] == [
        "8979.500000000000000000000000",
        "999.9999999999999999999999999",
    ]
    assert [row[1][0]["units"]["number"] for row in shown["rows"]] == ["8979.50", "1000.00"]
    assert shown["columns"] == exact["columns"], "the declared types tell an empty inventory from an empty set"
    json.dumps(shown)


def test_the_option_refuses_the_split_it_does_not_size(lots: Path) -> None:
    with pytest.raises(protocol.UsageError, match="--numberify"):
        query.rows_answer(lots, COST, numberify=True, display_digits=True)
