"""Unit tests for the bundled ``fava.plugins.amortize_over`` plugin (w1/401).

Each amortized transaction is judged on its own: one whose month count is not
a whole number from 1 to 1200 stays in the ledger unchanged with an error at
its own line, and every other one still splits, as in the hosted ledger
service's port (``backend-cluster/ledger/.../plugins/amortize-over.ts``).
"""

from __future__ import annotations

import datetime
import textwrap
from decimal import Decimal

import pytest
from beancount.core import data
from beancount.loader import load_string

from fava.plugins import amortize_over as plugin
from fava.plugins import forecast
from fava.plugins.amortize_over import MAX_AMORTIZE_MONTHS, amortize_over, split_amount

HEADER = """\
    2017-01-01 open Assets:Prepaid
    2017-01-01 open Expenses:Insurance
"""


def _amortized(months: str, amount: str = "600.00") -> str:
    return f"""\
2017-06-01 * "Insurance"
  amortize_months: {months}
  Assets:Prepaid  -{amount} USD
  Expenses:Insurance
"""


def _run(source: str) -> tuple[list[data.Transaction], list[str], list[data.Directive]]:
    entries, errors, options_map = load_string(textwrap.dedent(HEADER) + textwrap.dedent(source))
    assert not errors, errors
    new_entries, plugin_errors = amortize_over(entries, options_map)
    for error in plugin_errors:
        assert error.source is not None
        assert error.entry in entries  # the source transaction, unchanged
    txns = [e for e in new_entries if isinstance(e, data.Transaction)]
    return txns, [error.message for error in plugin_errors], new_entries


def _first_legs(txns: list[data.Transaction]) -> list[Decimal]:
    legs = []
    for txn in txns:
        units = txn.postings[0].units
        assert units is not None
        assert isinstance(units.number, Decimal)
        legs.append(units.number)
    return legs


@pytest.mark.parametrize(
    "months",
    [
        "0",
        "-3",
        "2.5",
        '"abc"',
        '""',
        "TRUE",
        "2017-01-01",
        "3 USD",
        "1201 USD",
        # Digits of other scripts, which Python's ``\d`` and ``Decimal`` read but
        # the hosted port does not (w31-routine/320).
        '"\u0663"',
        '"1\u0660"',
        '"\uff11"',
        '"\U0001d7d1"',
    ],
)
def test_a_bad_month_count_keeps_the_transaction_unchanged(months: str) -> None:
    txns, messages, _ = _run(_amortized(months) + _amortized("3").replace("Insurance", "Other", 1))
    assert messages == ["amortize_months must be a positive integer."]
    bad = [t for t in txns if t.narration == "Insurance"]
    assert len(bad) == 1
    assert _first_legs(bad) == [Decimal("-600.00")]
    # The valid one beside it still splits.
    assert [t.narration for t in txns if t.narration.startswith("Other")] == [
        "Other (1/3)",
        "Other (2/3)",
        "Other (3/3)",
    ]


@pytest.mark.parametrize("months", ["3", '"3"', '" 3 "', '"+3"', "3.00", '"3.0"'])
def test_whole_numbers_split_whether_written_as_numbers_or_digits(months: str) -> None:
    txns, messages, _ = _run(_amortized(months))
    assert messages == []
    assert [(t.date, t.narration) for t in txns] == [
        (datetime.date(2017, 6, 1), "Insurance (1/3)"),
        (datetime.date(2017, 7, 1), "Insurance (2/3)"),
        (datetime.date(2017, 8, 1), "Insurance (3/3)"),
    ]
    assert _first_legs(txns) == [Decimal("-200.00")] * 3


def test_the_cap_splits_without_recursing_and_one_more_is_refused() -> None:
    txns, messages, _ = _run(_amortized(str(MAX_AMORTIZE_MONTHS), "1200.00"))
    assert messages == []
    assert txns[0].narration == "Insurance (1/1200)"
    assert txns[0].date == datetime.date(2017, 6, 1)
    assert set(_first_legs(txns)) == {Decimal("-1.00")}

    txns, messages, _ = _run(_amortized(str(MAX_AMORTIZE_MONTHS + 1), "1200.00"))
    assert messages == [
        "amortize_months is 1201, which exceeds the maximum of 1200 months; the transaction was not amortized."
    ]
    assert [t.narration for t in txns] == ["Insurance"]


def test_a_transaction_without_two_postings_is_kept_with_its_error() -> None:
    txns, messages, _ = _run(
        """\
    2017-06-01 * "Insurance"
      amortize_months: 3
      Assets:Prepaid  -600.00 USD
      Expenses:Insurance  300.00 USD
      Expenses:Insurance  300.00 USD
    """
    )
    assert messages == ["Amortized transactions must have exactly two postings."]
    assert [(t.narration, len(t.postings)) for t in txns] == [("Insurance", 3)]


def test_future_copies_are_not_included() -> None:
    start = datetime.date.today().replace(day=1)
    source = f"""\
    {start.isoformat()} * "Insurance"
      amortize_months: 3
      Assets:Prepaid  -600.00 USD
      Expenses:Insurance
    """
    txns, messages, _ = _run(source)
    assert messages == []
    assert [t.narration for t in txns] == ["Insurance (1/3)"]


@pytest.mark.parametrize(
    ("amount", "periods", "parts"),
    [
        ("600.00", 3, ["200.00", "200.00", "200.00"]),
        ("100.00", 3, ["33.33", "33.34", "33.33"]),
        ("100.01", 3, ["33.34", "33.34", "33.33"]),
        ("10", 4, ["2", "3", "2", "3"]),
        ("5.00", 1, ["5.00"]),
    ],
)
def test_split_amount_quantizes_and_sums_exactly(amount: str, periods: int, parts: list[str]) -> None:
    split = split_amount(Decimal(amount), periods)
    assert split == [Decimal(part) for part in parts]
    assert [str(part) for part in split] == parts
    assert sum(split) == Decimal(amount)


def test_split_amount_handles_a_century_of_months() -> None:
    split = split_amount(Decimal("1000.00"), 1200)
    assert len(split) == 1200
    assert sum(split) == Decimal("1000.00")


def test_a_pass_makes_a_bounded_number_of_copies(monkeypatch: pytest.MonkeyPatch) -> None:
    """The first transaction that does not fit, and all after it, stay as written."""
    monkeypatch.setattr(plugin, "MAX_GENERATED_COPIES", 8)
    entries, errors, options_map = load_string(
        textwrap.dedent(HEADER) + "".join(_amortized(months) for months in ("5", "4", "2", "3"))
    )
    assert not errors, errors
    new_entries, plugin_errors = amortize_over(entries, options_map)
    txns = [e for e in new_entries if isinstance(e, data.Transaction)]
    assert [t.narration for t in txns] == [f"Insurance ({n}/5)" for n in range(1, 6)] + ["Insurance"] * 3
    assert [e.message for e in plugin_errors] == [
        "Transactions not amortized: 3. Plugins can generate at most 8 entries in one ledger."
    ]
    # Placed at the first one left whole.
    assert plugin_errors[0].entry is txns[5]


def test_copies_after_today_do_not_count(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(plugin, "MAX_GENERATED_COPIES", 1)
    start = datetime.date.today().replace(day=1)
    txns, messages, _ = _run(_amortized("1200").replace("2017-06-01", start.isoformat()))
    assert (messages, [t.narration for t in txns]) == ([], ["Insurance (1/1200)"])


def test_ordinary_use_is_far_below_the_copy_limit() -> None:
    assert plugin.MAX_GENERATED_COPIES == forecast.MAX_GENERATED_COPIES == 100_000
