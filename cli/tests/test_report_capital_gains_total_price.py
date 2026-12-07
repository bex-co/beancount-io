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
from pathlib import Path
from typing import Any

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
