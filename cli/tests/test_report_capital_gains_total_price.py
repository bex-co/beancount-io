"""A `@@` sale's proceeds are its written total, not the divided price multiplied back (w31-routine/263).

Beancount's parser keeps a `@@` total only as a per-unit price, the total
over the posting's units. A total the units do not divide runs to the
decimal context's 28 digits, so the price times the quantity came back with
a residue: `-0.333 AAA {100 USD} @@ 5.00 USD` read proceeds of
`5.000000000000000000000000002` and a gain of `-28.30000000000000000000000000`
in CSV and JSON.
"""

from __future__ import annotations

import csv
import io
import json
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from bea_engine.amounts import split_total_cost
from tests.report_helpers import bea, engine_json, write_ledger

REPRO = """\
option "operating_currency" "USD"
2020-01-01 open Assets:Broker
2020-01-01 open Assets:Cash
2020-01-01 open Income:Gains

2021-01-01 * "buy"
  Assets:Broker   0.333 AAA {100 USD}
  Assets:Cash   -33.30 USD

2021-06-01 * "sell"
  Assets:Broker  -0.333 AAA {100 USD, 2021-01-01} @@ 5.00 USD
  Assets:Cash      5.00 USD
  Income:Gains
"""

SPELLINGS = """\
option "operating_currency" "USD"
2020-01-01 open Assets:Broker "FIFO"
2020-01-01 open Assets:Other "FIFO"
2020-01-01 open Assets:Cash
2020-01-01 open Income:Gains
2020-01-01 open Liabilities:Payable "FIFO"

2021-01-01 * "buy"
  Assets:Broker   0.333 AAA {100 USD}
  Assets:Cash   -33.30 USD

2021-01-02 * "buy"
  Assets:Broker   0.333 AAA {110 USD}
  Assets:Cash   -36.63 USD

2021-06-01 * "two lots, one total"
  Assets:Broker  -0.666 AAA {} @@ 10.00 USD ; not @@ 3 USD
  Assets:Cash      10.00 USD
  Income:Gains

2021-01-01 * "buy"
  Assets:Other   3 BBB {30 USD}
  Assets:Cash   -90 USD

2021-07-01 * "a total written as arithmetic"
  Assets:Other  -3 BBB {} @@ (40 + 60.00) USD
  Assets:Cash   100.00 USD
  Income:Gains

2021-01-01 * "short"
  Liabilities:Payable  -0.333 CCC {100 USD}
  Assets:Cash   33.30 USD

2021-02-01 * "cover"
  Liabilities:Payable  0.333 CCC {100 USD} @@ 5.00 USD
  Assets:Cash   -5.00 USD
  Income:Gains

2021-01-01 * "buy"
  Assets:Broker   1 DDD {10 USD}
  Assets:Cash   -10 USD

2021-10-02 * "a per-unit price as written"
  Assets:Broker  -0.333 DDD {10 USD} @ 15.01501501501501501501501502 USD
  Assets:Cash   5.00 USD
  Income:Gains
"""


def _gains(tmp_path: Path, ledger: str) -> list[dict[str, Any]]:
    path = write_ledger(tmp_path, ledger)
    rows: list[dict[str, Any]] = engine_json(["report", "--file", str(path), "--kind", "capital-gains"], tmp_path)[
        "data"
    ]["rows"]
    return rows


def _run(tmp_path: Path, *args: str) -> str:
    ledger = write_ledger(tmp_path, REPRO)
    proc = bea(["--file", str(ledger), *args], tmp_path)
    assert proc.returncode == 0, proc.stderr
    return proc.stdout


def test_the_sale_reads_its_written_total_in_json(tmp_path: Path) -> None:
    data = json.loads(_run(tmp_path, "--json", "report", "capital-gains"))["data"]

    (row,) = data["rows"]
    assert row["proceeds"] == {"number": "5.00", "currency": "USD"}
    assert row["basis"] == {"number": "33.300", "currency": "USD"}
    assert row["gain"] == {"number": "-28.300", "currency": "USD"}
    assert data["totals"]["one_year_or_less"] == {"USD": "-28.300"}


def test_the_sale_reads_its_written_total_in_csv(tmp_path: Path) -> None:
    (row,) = csv.DictReader(io.StringIO(_run(tmp_path, "report", "capital-gains", "--format", "csv")))

    assert (row["proceeds"], row["basis"], row["gain"]) == ("5.00", "33.300", "-28.300")


def test_the_sale_reads_its_written_total_in_text(tmp_path: Path) -> None:
    out = _run(tmp_path, "report", "capital-gains")

    (row,) = [line for line in out.splitlines() if line.startswith("2021-06-01")]
    assert row.split()[-6:] == ["5.00", "USD", "33.30", "USD", "-28.30", "USD"]
    assert "One year or less:    -28.30 USD" in out


def test_each_lot_takes_its_share_of_the_total(tmp_path: Path) -> None:
    """A split sale, an arithmetic total, a cover, and a `@` price that states its own digits."""
    rows = [
        (row["sold"], row["acquired"], row["proceeds"]["number"], row["basis"]["number"], row["gain"]["number"])
        for row in _gains(tmp_path, SPELLINGS)
    ]

    assert rows == [
        # The cover pays the total: it is the basis, and the short's cost the proceeds.
        ("2021-02-01", "2021-01-01", "33.300", "5.00", "28.300"),
        # Each lot of 0.333 sells for half of 10.00; the comment's `@@` is text.
        ("2021-06-01", "2021-01-01", "5.00", "33.300", "-28.300"),
        ("2021-06-01", "2021-01-02", "5.00", "36.630", "-31.630"),
        ("2021-07-01", "2021-01-01", "100.00", "90", "10.00"),
        # A per-unit price is the posting's own figure, so it multiplies back as written.
        ("2021-10-02", "2021-01-01", "5.000000000000000000000000002", "3.330", "1.670000000000000000000000002"),
    ]


def _lots(account: str, cost: str, sale: str, sizes: tuple[int, ...] = (1, 1, 1)) -> str:
    """Lots of `sizes` units at `cost` in a `"FIFO"` `account`, then one line closing them all at `sale`."""
    sign = -1 if account.startswith("Liabilities") else 1
    lots = "".join(
        f'\n2025-01-0{day} * "open a lot"\n  {account}  {sign * size} AAA {{{cost} USD}}\n  Assets:Cash\n'
        for day, size in enumerate(sizes, start=2)
    )
    return f"""\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open {account} "FIFO"
2025-01-01 open Income:Gains
2025-01-01 open Equity:Opening

2025-01-01 * "fund"
  Assets:Cash  1000.00 USD
  Equity:Opening
{lots}
2025-03-01 * "close the lots for one total"
  {account}  {-sign * sum(sizes)} AAA {{}} @@ {sale} USD
  Assets:Cash  {"-" if sign < 0 else ""}{sale} USD
  Income:Gains
"""


UNEVEN = _lots("Assets:Broker", "100.00", "1000.00")


def _stdout(tmp_path: Path, ledger: str, *args: str) -> str:
    path = write_ledger(tmp_path, ledger)
    proc = bea(["--file", str(path), *args], tmp_path)
    assert proc.returncode == 0, proc.stderr
    return proc.stdout


def test_lots_the_total_does_not_divide_share_it_to_the_cent_in_json(tmp_path: Path) -> None:
    """Three 1-unit lots of `@@ 1000.00` read `333.3333333333333333333333333` each and totalled 699.99 (w1/613)."""
    data = json.loads(_stdout(tmp_path, UNEVEN, "--json", "report", "capital-gains"))["data"]

    assert [row["proceeds"]["number"] for row in data["rows"]] == ["333.33", "333.34", "333.33"]
    assert [row["gain"]["number"] for row in data["rows"]] == ["233.33", "233.34", "233.33"]
    assert sum(Decimal(row["proceeds"]["number"]) for row in data["rows"]) == Decimal("1000.00")
    assert data["totals"]["one_year_or_less"] == {"USD": "700.00"}


def test_lots_the_total_does_not_divide_share_it_to_the_cent_in_text_and_csv(tmp_path: Path) -> None:
    out = _stdout(tmp_path, UNEVEN, "report", "capital-gains")
    rows = list(csv.DictReader(io.StringIO(_stdout(tmp_path, UNEVEN, "report", "capital-gains", "--format", "csv"))))

    assert "One year or less:    700.00 USD" in out
    assert [(row["proceeds"], row["gain"]) for row in rows] == [
        ("333.33", "233.33"),
        ("333.34", "233.34"),
        ("333.33", "233.33"),
    ]
    assert "-700.00 USD" in _stdout(tmp_path, UNEVEN, "balance", "Gains")


@pytest.mark.parametrize(
    ("ledger", "column", "shares", "total", "booked"),
    [
        # Three 1.00 lots sold for one 10.00: 3 × 2.33 read 6.99 against the booked 7.00.
        (_lots("Assets:Broker", "1.00", "10.00"), "proceeds", ["3.33", "3.34", "3.33"], "7.00", "-7.00"),
        # A cover pays the total, so the share is each lot's basis: 3 × 96.67 read 290.01.
        (_lots("Liabilities:Short", "100.00", "10.00"), "basis", ["3.33", "3.34", "3.33"], "290.00", "-290.00"),
    ],
    ids=["sale", "cover"],
)
def test_the_shares_sum_to_the_total_and_the_gains_to_the_booked_gain(
    tmp_path: Path, ledger: str, column: str, shares: list[str], total: str, booked: str
) -> None:
    data = json.loads(_stdout(tmp_path, ledger, "--json", "report", "capital-gains"))["data"]

    assert [row[column]["number"] for row in data["rows"]] == shares
    assert data["totals"]["one_year_or_less"] == {"USD": total}
    assert f"One year or less:    {total} USD" in _stdout(tmp_path, ledger, "report", "capital-gains")
    assert f"{booked} USD" in _stdout(tmp_path, ledger, "balance", "Gains")


TOTAL_COST = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker "FIFO"
2025-01-01 open Income:Gains

2025-01-02 * "buy three for a stated total"
  Assets:Broker   3 AAA {{1000.00 USD}}
  Assets:Cash   -1000.00 USD

2025-03-01 * "sell all, naming the total cost"
  Assets:Broker  -3 AAA {{1000.00 USD}} @@ 1700.00 USD
  Assets:Cash     1700.00 USD
  Income:Gains
"""

TOTAL_COST_EMPTY_SPEC = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker "FIFO"
2025-01-01 open Income:Gains

2025-01-02 * "buy three for a stated total"
  Assets:Broker   3 AAA {{1000.00 USD}}
  Assets:Cash   -1000.00 USD

2025-03-01 * "sell all, lot left to booking"
  Assets:Broker  -3 AAA {} @@ 1700.00 USD
  Assets:Cash     1700.00 USD
  Income:Gains
"""

TOTAL_COST_PARTIAL = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker "FIFO"
2025-01-01 open Income:Gains

2025-01-02 * "buy three for a stated total"
  Assets:Broker   3 AAA {{1000.00 USD}}
  Assets:Cash   -1000.00 USD

2025-03-01 * "sell one"
  Assets:Broker  -1 AAA {} @@ 600.00 USD
  Assets:Cash     600.00 USD
  Income:Gains

2025-04-01 * "sell the second"
  Assets:Broker  -1 AAA {} @@ 600.00 USD
  Assets:Cash     600.00 USD
  Income:Gains

2025-05-01 * "sell the last"
  Assets:Broker  -1 AAA {} @@ 600.00 USD
  Assets:Cash     600.00 USD
  Income:Gains
"""

TOTAL_COST_COVER = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Liabilities:Short "FIFO"
2025-01-01 open Income:Gains

2025-01-02 * "short three for a stated total"
  Liabilities:Short  -3 AAA {{1000.00 USD}}
  Assets:Cash         1000.00 USD

2025-03-01 * "cover all"
  Liabilities:Short   3 AAA {} @@ 300.00 USD
  Assets:Cash        -300.00 USD
  Income:Gains
"""

COMPOUND_COST = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker "FIFO"
2025-01-01 open Income:Gains

2025-01-02 * "buy three, commission folded into the cost"
  Assets:Broker   3 AAA {300.00 # 10.00 USD}
  Assets:Cash   -910.00 USD

2025-03-01 * "sell all"
  Assets:Broker  -3 AAA {} @@ 1700.00 USD
  Assets:Cash     1700.00 USD
  Income:Gains
"""

COMPOUND_COST_COVER = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Liabilities:Short "FIFO"
2025-01-01 open Income:Gains

2025-01-02 * "short three, commission folded into the cost"
  Liabilities:Short  -3 AAA {300.00 # 10.00 USD}
  Assets:Cash         910.00 USD

2025-03-01 * "cover all"
  Liabilities:Short   3 AAA {} @@ 300.00 USD
  Assets:Cash        -300.00 USD
  Income:Gains
"""

COMPOUND_COST_PARTIAL = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker "FIFO"
2025-01-01 open Income:Gains

2025-01-02 * "buy three, commission folded into the cost"
  Assets:Broker   3 AAA {300.00 # 10.00 USD}
  Assets:Cash   -910.00 USD

2025-03-01 * "sell one"
  Assets:Broker  -1 AAA {} @@ 400.00 USD
  Assets:Cash     400.00 USD
  Income:Gains

2025-04-01 * "sell the other two"
  Assets:Broker  -2 AAA {} @@ 800.00 USD
  Assets:Cash     800.00 USD
  Income:Gains
"""

# Sales written in whole numbers infer no quantum, so booking leaves each
# filled-in gain at the 28-digit quotient (w1/631).
WHOLE_NUMBER_SALES = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker "FIFO"
2025-01-01 open Income:Gains
2025-01-01 open Equity:Opening-Balances

2025-01-02 * "buy three for a stated total"
  Assets:Broker   3 AAA {{1000 USD}}
  Assets:Cash

2025-03-01 * "sell one"
  Assets:Broker  -1 AAA {} @ 600 USD
  Assets:Cash     600 USD
  Income:Gains

2025-04-01 * "sell the second"
  Assets:Broker  -1 AAA {} @ 600 USD
  Assets:Cash     600 USD
  Income:Gains

2025-05-01 * "sell the last"
  Assets:Broker  -1 AAA {} @ 600 USD
  Assets:Cash     600 USD
  Income:Gains
"""

# The one line in cents: reports print USD at two places.
CENTS_OPENING = """
2025-01-01 * "opening balance"
  Assets:Cash   2500.00 USD
  Equity:Opening-Balances
"""

# Every leg written: booking fills in and rounds nothing.
WRITTEN_FINER_GAINS = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker "FIFO"
2025-01-01 open Income:Gains

2025-01-02 * "buy three for a stated total"
  Assets:Broker   3 AAA {{1000.00 USD}}
  Assets:Cash   -1000.00 USD

2025-03-01 * "sell one"
  Assets:Broker  -1 AAA {} @@ 600.00 USD
  Assets:Cash     600.00 USD
  Income:Gains   -266.667 USD

2025-04-01 * "sell the second"
  Assets:Broker  -1 AAA {} @@ 600.00 USD
  Assets:Cash     600.00 USD
  Income:Gains   -266.667 USD

2025-05-01 * "sell the last"
  Assets:Broker  -1 AAA {} @@ 600.00 USD
  Assets:Cash     600.00 USD
  Income:Gains   -266.666 USD
"""


def test_a_total_cost_is_the_basis_not_its_divided_price(tmp_path: Path) -> None:
    """`{{1000.00 USD}}` over three units books basis 1000.00, as `_total_price_share` does for `@@` proceeds."""
    # A gain the sale writes is rounded by no one, and the basis read 999.99...9 to 28 digits beside it.
    written_gain = TOTAL_COST_EMPTY_SPEC.replace("  Income:Gains\n", "  Income:Gains  -700.00 USD\n")
    for ledger in (TOTAL_COST, TOTAL_COST_EMPTY_SPEC, written_gain):
        (row,) = _gains(tmp_path, ledger)
        assert row["basis"] == {"number": "1000.00", "currency": "USD"}
        assert row["proceeds"] == {"number": "1700.00", "currency": "USD"}
        assert row["gain"] == {"number": "700.00", "currency": "USD"}


@pytest.mark.parametrize(
    ("ledger", "gains", "total"),
    [
        # A running share of the total read 333.34 for the middle sale, a
        # 266.66 gain no posting holds, and the rows totalled 800.00 (w1/621).
        (TOTAL_COST_PARTIAL, ["266.67", "266.67", "266.67"], "800.01"),
        # Rounded where the cost was written, these read 333 and 267.00.
        (TOTAL_COST_PARTIAL.replace("{{1000.00 USD}}", "{{1000 USD}}"), ["266.67", "266.67", "266.67"], "800.01"),
        # A sale written finer books its gain finer, and rounding at cents read 266.670.
        (TOTAL_COST_PARTIAL.replace("600.00 USD", "600.000 USD"), ["266.667", "266.667", "266.667"], "800.001"),
        # The quotient multiplied back read 96.6666666666666666666666667.
        (COMPOUND_COST_PARTIAL, ["96.67", "193.33"], "290.00"),
        # Booking rounds no gain of a sale in whole numbers, and rounding the
        # basis where {{1000 USD}} was written read 267 per row and 801 (w1/631).
        (WHOLE_NUMBER_SALES + CENTS_OPENING, ["266.6666666666666666666666667"] * 3, "800.0000000000000000000000001"),
        (
            WHOLE_NUMBER_SALES.replace("{{1000 USD}}", "{300 # 10 USD}"),
            ["296.6666666666666666666666667"] * 3,
            "890.0000000000000000000000001",
        ),
    ],
    ids=["total", "whole-number-total", "finer-sale", "compound", "whole-number-sales", "whole-number-compound"],
)
def test_separate_sales_of_a_lot_read_the_gain_each_one_booked(
    tmp_path: Path, ledger: str, gains: list[str], total: str
) -> None:
    """Each sale books its gain from the divided cost, so its row is that gain and the rows foot to the account."""
    data = json.loads(_stdout(tmp_path, ledger, "--json", "report", "capital-gains"))["data"]
    booked = json.loads(
        _stdout(tmp_path, ledger, "--json", "query", "SELECT date, number WHERE account = 'Income:Gains'")
    )["data"]["rows"]
    rows = list(csv.DictReader(io.StringIO(_stdout(tmp_path, ledger, "report", "capital-gains", "--format", "csv"))))

    assert [row["gain"]["number"] for row in data["rows"]] == gains
    assert [[row["sold"], str(-Decimal(row["gain"]["number"]))] for row in data["rows"]] == booked
    assert data["totals"]["one_year_or_less"] == {"USD": total}
    assert -sum(Decimal(number) for _, number in booked) == Decimal(total)
    assert [row["gain"] for row in rows] == gains


def test_sales_in_whole_numbers_print_their_booked_gains_at_the_ledgers_places(tmp_path: Path) -> None:
    """Each row read `333.00 USD  267.00 USD` and the total `801.00 USD` against a booked `-800.00` (w1/631)."""
    out = _stdout(tmp_path, WHOLE_NUMBER_SALES + CENTS_OPENING, "report", "capital-gains")

    assert out.count("600.00 USD  333.33 USD  266.67 USD") == 3
    assert "One year or less:    800.01 USD" in out


def test_a_sale_that_writes_its_gain_reads_it_at_its_finest_places(tmp_path: Path) -> None:
    """Booking rounds no written leg; rounded at the cents of `600.00`, each row read `266.670` (w1/631)."""
    data = json.loads(_stdout(tmp_path, WRITTEN_FINER_GAINS, "--json", "report", "capital-gains"))["data"]
    out = _stdout(tmp_path, WRITTEN_FINER_GAINS, "report", "capital-gains")

    assert [(row["basis"]["number"], row["gain"]["number"]) for row in data["rows"]] == [("333.333", "266.667")] * 3
    assert data["totals"]["one_year_or_less"] == {"USD": "800.001"}
    assert out.count("600.000 USD  333.333 USD  266.667 USD") == 3
    assert "One year or less:    800.001 USD" in out


@pytest.mark.parametrize(
    ("ledger", "figures"),
    [
        (COMPOUND_COST, ("1700.00", "910.00", "790.00")),
        (COMPOUND_COST_COVER, ("910.00", "300.00", "610.00")),
        (COMPOUND_COST.replace("  Income:Gains\n", "  Income:Gains  -790.00 USD\n"), ("1700.00", "910.00", "790.00")),
    ],
    ids=["sale", "cover", "sale-written-gain"],
)
def test_a_compound_cost_reads_like_its_total_cost_twin(
    tmp_path: Path, ledger: str, figures: tuple[str, str, str]
) -> None:
    """`{300.00 # 10.00 USD}` books as `{{910.00 USD}}` does; its basis read `909.99...9` to 28 digits (w1/621)."""
    twin = ledger.replace("{300.00 # 10.00 USD}", "{{910.00 USD}}")
    rows = list(csv.DictReader(io.StringIO(_stdout(tmp_path, ledger, "report", "capital-gains", "--format", "csv"))))

    for written in (ledger, twin):
        (row,) = _gains(tmp_path, written)
        assert (row["proceeds"]["number"], row["basis"]["number"], row["gain"]["number"]) == figures
    assert [(row["proceeds"], row["basis"], row["gain"]) for row in rows] == [figures]


@pytest.mark.parametrize(
    ("text", "written"),
    [
        ("3 AAA {{1000.00 USD}}", ("0", "1000.00", "USD")),
        ('3 AAA {{1000.00 USD, 2025-01-02, "lot #1"}} ; {{5 USD}}', ("0", "1000.00", "USD")),
        ("3 AAA {300.00 # 10.00 USD}", ("300.00", "10.00", "USD")),
        ("3 AAA {300 #10.00 USD, 2025-01-02}", ("300", "10.00", "USD")),
        ("3 AAA {# 10.00 USD}", ("0", "10.00", "USD")),
        # Past the plain spelling, Beancount's own parser reads the spec.
        ('3 AAA {2025-01-02, 300.00 # 10.00 USD, "x"}', ("300.00", "10.00", "USD")),
        ("3 AAA {{2025-01-02, 1,000.00 USD}}", ("0", "1000.00", "USD")),
        ("3 AAA {(100+200) # 10.00 USD}", ("300", "10.00", "USD")),
        ("3 AAA {{1000USD}}", ("0", "1000", "USD")),
        ("3 AAA {300.00 # USD}", None),
        ("3 AAA {300.00 USD} ; {1 # 2 USD}", None),
        ('3 AAA {"a # b", 300.00 USD}', None),
    ],
)
def test_split_total_cost_reads_a_total_and_a_compound_cost(text: str, written: tuple[str, str, str] | None) -> None:
    split = split_total_cost(text)

    assert (None if split is None else (format(split[0], "f"), format(split[1], "f"), split[2])) == written


def test_a_cover_reads_the_short_total_cost_as_proceeds(tmp_path: Path) -> None:
    (row,) = _gains(tmp_path, TOTAL_COST_COVER)

    assert row["proceeds"] == {"number": "1000.00", "currency": "USD"}
    assert row["basis"] == {"number": "300.00", "currency": "USD"}
    assert row["gain"] == {"number": "700.00", "currency": "USD"}


def test_unequal_lots_share_the_total_by_running_quantity(tmp_path: Path) -> None:
    """A 1-unit and a 2-unit lot of one `@@ 10.00`: thirds, rounded where the running quantity lands."""
    ledger = _lots("Assets:Broker", "100.00", "10.00", sizes=(1, 2))

    rows = [(row["acquired"], row["quantity"]["number"], row["proceeds"]["number"]) for row in _gains(tmp_path, ledger)]

    assert rows == [("2025-01-02", "1", "3.33"), ("2025-01-03", "2", "6.67")]
