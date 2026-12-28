"""A split whose total cost does not divide evenly is told the two lots that balance (w1/556).

Beancount turns `30 VTI {{1000.00 USD, 2025-02-03}}` into a cost per unit at
28 significant digits, and 30 of those miss 1000.00 by 1e-25. A split has no
posting in USD to set a tolerance, so a ledger without an
`inferred_tolerance_default` refused it with only "Transaction does not
balance: (-0.0000000000000000000000001 USD)". The refusal stays, and now names
the posting, why it misses, and two lots on the same date whose costs sum to
the total. Any other imbalance keeps upstream's words alone. w1/555's remedy
for a split that leaves its lot's date out gives the same two lots, also where
the split states a cost per unit that misses the total (w1/558).
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import appending
from tests.report_helpers import bea, write_ledger

# No tolerance option, as a plain `bea init` ledger has none.
LEDGER = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Checking USD
2025-01-01 open Assets:Brokerage:VTI VTI
2025-01-01 open Equity:Opening USD

2025-01-01 * "Opening"
  Assets:Checking  5000.00 USD
  Equity:Opening

2025-02-03 * "Buy VTI"
  Assets:Brokerage:VTI  10 VTI {100.00 USD}
  Assets:Checking  -1000.00 USD
"""

SOLD = "Assets:Brokerage:VTI -10 VTI {100.00 USD, 2025-02-03}"
TOTAL = "Assets:Brokerage:VTI 30 VTI {{1000.00 USD, 2025-02-03}}"
TWO_LOTS = ("Assets:Brokerage:VTI 29 VTI {33.33 USD, 2025-02-03}", "Assets:Brokerage:VTI 1 VTI {33.43 USD, 2025-02-03}")
IMBALANCE = "Proposed append (not written): Transaction does not balance: (-0.0000000000000000000000001 USD)"
HINT = (
    "The posting 'Assets:Brokerage:VTI 30 VTI {{1000.00 USD, 2025-02-03}}' costs 1000.00 USD for 30 VTI, and "
    "1000.00 / 30 does not end, so Beancount's cost per unit, kept to 28 digits "
    "(33.33333333333333333333333333 USD), misses the total by 0.0000000000000000000000001 USD. Write it as two "
    "lots whose costs sum to the total: 'Assets:Brokerage:VTI 29 VTI {33.33 USD, 2025-02-03}', "
    "'Assets:Brokerage:VTI 1 VTI {33.43 USD, 2025-02-03}'."
)
INVALID = "The change would leave the ledger invalid; nothing was written."


def _add(ledger: Path, *postings: str, json_output: bool = False, date: str = "2025-06-02") -> Any:
    flags = [part for posting in postings for part in ("-p", posting)]
    head = ["--json"] if json_output else []
    argv = [*head, "--no-input", "--file", str(ledger), "add", "transaction", "Split", "--date", date, *flags]
    return bea(argv, ledger.parent)


def _lots(ledger: Path) -> list[tuple[str, str, str]]:
    query = "SELECT units(position), cost(position), cost_date WHERE date = 2025-06-02 AND number > 0"
    result = bea(["--json", "--file", str(ledger), "query", query], ledger.parent)
    assert result.returncode == 0, result.stderr
    return [
        (f"{units['number']} {units['currency']}", f"{cost['number']} {cost['currency']}", cost_date)
        for units, cost, cost_date in json.loads(result.stdout)["data"]["rows"]
    ]


def test_a_total_cost_that_does_not_divide_evenly_is_told_the_two_lots(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, SOLD, TOTAL)
    assert result.returncode == 1, result.stderr
    assert " ".join(result.stderr.split()) == f"Error: {INVALID} {IMBALANCE} {HINT}"
    assert ledger.read_text() == LEDGER

    refused = _add(ledger, SOLD, TOTAL, json_output=True)
    assert refused.returncode == 1, refused.stderr
    error = json.loads(refused.stderr)["error"]
    assert (error["category"], error["message"], error["details"]) == ("validation", INVALID, [IMBALANCE, HINT])
    assert ledger.read_text() == LEDGER

    # The two lots the refusal gives write, on the lot's date, for the whole total.
    fixed = _add(ledger, SOLD, *TWO_LOTS)
    assert fixed.returncode == 0, fixed.stderr
    assert sorted(_lots(ledger)) == [
        ("1 VTI", "33.43 USD", "2025-02-03"),
        ("29 VTI", "966.57 USD", "2025-02-03"),
    ]


@pytest.mark.parametrize(
    ("postings", "detail"),
    [
        # A cost per unit rounded by hand misses by more than a total's dust.
        (
            (SOLD, "Assets:Brokerage:VTI 30 VTI {33.3333 USD, 2025-02-03}"),
            "Proposed append (not written): Transaction does not balance: (-0.0010 USD)",
        ),
        # A total cost that is simply wrong.
        (
            (SOLD, "Assets:Brokerage:VTI 30 VTI {{999.00 USD, 2025-02-03}}"),
            "Proposed append (not written): Transaction does not balance: (-1.00 USD)",
        ),
        # Cash that does not add up.
        (("Assets:Checking 10.00 USD", "Equity:Opening -9.00 USD"), None),
    ],
    ids=["per-unit", "wrong-total", "cash"],
)
def test_any_other_imbalance_keeps_upstream_words(
    tmp_path: Path, postings: tuple[str, ...], detail: str | None
) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, *postings, json_output=True)
    assert result.returncode == 1, result.stderr
    error = json.loads(result.stderr)["error"]
    assert error["message"] == INVALID
    details = error["details"]
    assert len(details) == 1 and "does not balance" in details[0]
    if detail is not None:
        assert details == [detail]
    assert "28 digits" not in result.stderr
    assert ledger.read_text() == LEDGER


def test_a_total_that_divides_evenly_keeps_the_total_cost_form(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, SOLD, "Assets:Brokerage:VTI 40 VTI {{1000.00 USD, 2025-02-03}}")
    assert result.returncode == 0, result.stderr
    assert _lots(ledger) == [("40 VTI", "1000.00 USD", "2025-02-03")]


def test_a_split_that_leaves_the_lot_date_out_is_told_two_lots_that_write(tmp_path: Path) -> None:
    # w1/555 told this split the total-cost form with the date, which the dust then refused.
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, "Assets:Brokerage:VTI -10 VTI {}", "Assets:Brokerage:VTI 30 VTI {}")
    assert result.returncode == 2, result.stderr
    message = " ".join(result.stderr.split())
    assert (
        "Write it as 2 postings to keep the lot's date: 'Assets:Brokerage:VTI 29 VTI {33.33 USD, 2025-02-03}', "
        "'Assets:Brokerage:VTI 1 VTI {33.43 USD, 2025-02-03}'. 1000.00 USD over 30 VTI does not divide evenly, so "
        "those are lots whose costs sum to the total exactly;"
    ) in message
    assert "{{1000.00 USD, 2025-02-03}}" not in message
    assert ledger.read_text() == LEDGER

    fixed = _add(ledger, "Assets:Brokerage:VTI -10 VTI {}", *TWO_LOTS)
    assert fixed.returncode == 0, fixed.stderr
    assert {cost_date for _, _, cost_date in _lots(ledger)} == {"2025-02-03"}


def _suggested(message: str) -> list[str]:
    """The postings an undated move's refusal says to write."""
    keep = message.split(" Write ", 1)[1].split(": ", 1)[1].split(". ")[0]
    return re.findall(r"'([^']*)'", keep)


@pytest.mark.parametrize("sold", ["Assets:Brokerage:VTI -10 VTI {}", SOLD])
def test_an_undated_split_at_a_stated_cost_per_unit_is_told_two_lots_that_write(tmp_path: Path, sold: str) -> None:
    # w1/555 told this split its own cost per unit with the date, which missed 1000.00 USD by 0.0010.
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, sold, "Assets:Brokerage:VTI 30 VTI {33.3333 USD}")
    assert result.returncode == 2, result.stderr
    message = " ".join(result.stderr.split())
    assert _suggested(message) == list(TWO_LOTS)
    assert (
        "30 VTI at 33.3333 USD come to 999.9990 USD, not the 1000.00 USD the moved units cost, so the cost per unit "
        "as stated would leave the transaction unbalanced. 1000.00 USD over 30 VTI does not divide evenly,"
    ) in message
    assert "{33.3333 USD, 2025-02-03}" not in message
    assert ledger.read_text() == LEDGER

    fixed = _add(ledger, sold, *_suggested(message))
    assert fixed.returncode == 0, fixed.stderr
    assert sorted(_lots(ledger)) == [("1 VTI", "33.43 USD", "2025-02-03"), ("29 VTI", "966.57 USD", "2025-02-03")]


def test_an_undated_split_at_a_cost_per_unit_that_balances_keeps_it(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, SOLD, "Assets:Brokerage:VTI 40 VTI {25.00 USD}")
    assert result.returncode == 2, result.stderr
    message = " ".join(result.stderr.split())
    assert _suggested(message) == ["Assets:Brokerage:VTI 40 VTI {25.00 USD, 2025-02-03}"]
    assert " come to " not in message

    fixed = _add(ledger, SOLD, *_suggested(message))
    assert fixed.returncode == 0, fixed.stderr
    assert _lots(ledger) == [("40 VTI", "1000.00 USD", "2025-02-03")]


def test_a_bulk_row_and_ask_text_carry_the_two_lots(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    rows = [
        {
            "date": "2025-06-02",
            "narration": "Split",
            "postings": [
                {"account": "Assets:Brokerage:VTI", "amount": "-10 VTI {100.00 USD, 2025-02-03}"},
                {
                    "account": "Assets:Brokerage:VTI",
                    "units": {"number": "30", "currency": "VTI"},
                    "cost": {"number_total": "1000.00", "currency": "USD", "date": "2025-02-03"},
                },
            ],
        }
    ]
    source = tmp_path / "rows.json"
    source.write_text(json.dumps(rows))
    result = bea(
        ["--json", "--no-input", "--file", str(ledger), "add", "transactions", "--from", str(source)], tmp_path
    )
    assert result.returncode == 1, result.stderr
    assert json.loads(result.stderr)["error"]["details"] == [f"Row 1: {IMBALANCE}; {HINT}"]
    assert ledger.read_text() == LEDGER

    text = f'2025-06-02 * "Split"\n  {SOLD}\n  {TOTAL}\n'
    with pytest.raises(protocol.LedgerError) as refused:
        appending.answer(ledger, text, dry_run=True)
    assert HINT in refused.value.details
    assert ledger.read_text() == LEDGER


@pytest.mark.parametrize(
    ("units", "total", "legs"),
    [
        ("30", "1000.00", [("29", "33.33"), ("1", "33.43")]),
        ("-30", "1000.00", [("-29", "33.33"), ("-1", "33.43")]),
        ("30", "1000", [("29", "33"), ("1", "43")]),
        ("7.5", "1000.00", [("6.5", "133.33"), ("1", "133.355")]),
        ("0.3", "1000.00", [("0.2", "3333.33"), ("0.1", "3333.34")]),
        ("40", "1000.00", None),
    ],
)
def test_the_lots_sum_to_the_total_exactly(units: str, total: str, legs: list[tuple[str, str]] | None) -> None:
    from beancount.core.position import Cost

    from bea_engine.ledger.lot_specs import _total_cost_legs

    cost = Cost(None, "USD", None, None)
    written = _total_cost_legs("Assets:Broker", Decimal(units), "VTI", cost, Decimal(total))
    if legs is None:
        assert written == [f"Assets:Broker {units} VTI {{{{{total} USD}}}}"]
        return
    assert written == [f"Assets:Broker {count} VTI {{{per} USD}}" for count, per in legs]
    assert sum(abs(Decimal(count)) * Decimal(per) for count, per in legs) == Decimal(total)
