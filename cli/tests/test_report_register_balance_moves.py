"""A register in a conversion target the ledger only quotes shows every row's move (w1/393).

w1/390 widened such a currency until each printed figure kept two
significant digits. Two significant digits of a balance near `0.1 BTC` are
two decimals, so at `price BTC 95000.00 USD` a lunch, a dinner and a 250 USD
grocery run each left the BALANCE column where the row before had it. The
column now also widens until each row's move from the balance before it keeps
two significant digits, still at one precision per currency. A row that
moves nothing widens nothing; JSON and CSV keep every digit.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from tests.report_helpers import bea, write_ledger

CHECKING = """option "operating_currency" "USD"

2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD

2026-01-01 price BTC 95000.00 USD

2026-01-02 * "Opening"
  Assets:Checking  10000.00 USD
  Equity:Opening

2026-01-03 * "Deli" "Lunch"
  Expenses:Food  12.30 USD
  Assets:Checking

2026-01-04 * "Deli" "Dinner"
  Expenses:Food  45.00 USD
  Assets:Checking

2026-01-05 * "Grocer" "Groceries"
  Expenses:Food  250.00 USD
  Assets:Checking
"""

RENT = """option "operating_currency" "USD"

2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Rent USD
2026-01-01 open Equity:Opening USD

2026-01-01 price BTC 95000.00 USD

2026-01-02 * "Opening"
  Assets:Checking  3650.00 USD
  Equity:Opening

2026-01-03 * "Landlord" "Rent"
  Expenses:Rent  1800.00 USD
  Assets:Checking

2026-01-04 * "Deli" "Lunch"
  Expenses:Food  12.30 USD
  Assets:Checking
"""


def _balances(tmp_path: Path, ledger: str, account: str, *argv: str) -> list[str]:
    """The BALANCE cell of every register row, in order."""
    path = write_ledger(tmp_path, ledger)
    proc = bea(["--file", str(path), "report", "register", account, *argv], tmp_path)
    assert proc.returncode == 0, proc.stderr
    assert proc.stderr == ""
    return [" ".join(line.split()[-2:]) for line in proc.stdout.splitlines() if re.match(r"\d{4}-\d\d-\d\d ", line)]


def test_every_purchase_moves_the_bitcoin_balance(tmp_path: Path) -> None:
    # The lunch's -0.000129… BTC needs five decimals to keep two digits.
    assert _balances(tmp_path, CHECKING, "Assets:Checking", "-x", "BTC") == [
        "0.10526 BTC",
        "0.10513 BTC",
        "0.10466 BTC",
        "0.10203 BTC",
    ]


def test_an_expenses_register_moves_with_each_posting(tmp_path: Path) -> None:
    """A flow's running balance sums each posting's own value; a lunch after rent still shows."""
    assert _balances(tmp_path, RENT, "Expenses", "-x", "BTC") == ["0.01895 BTC", "0.01908 BTC"]


def test_a_row_that_moves_nothing_widens_nothing(tmp_path: Path) -> None:
    """A balance assertion at an unchanged quote repeats the balance at the precision the postings set."""
    ledger = CHECKING + "\n2026-01-06 balance Assets:Checking 9692.70 USD\n"
    rows = _balances(tmp_path, ledger, "Assets:Checking", "-x", "BTC")
    assert rows[-2:] == ["0.10203 BTC", "0.10203 BTC"]


def test_the_closing_row_shows_its_revaluation(tmp_path: Path) -> None:
    """A later quote that moves the balance by 0.0000011 BTC still separates the as-of row from the last posting."""
    ledger = CHECKING + "\n2026-01-10 price BTC 95001.00 USD\n"
    assert _balances(tmp_path, ledger, "Assets:Checking", "-x", "BTC") == [
        "0.1052632 BTC",
        "0.1051337 BTC",
        "0.1046600 BTC",
        "0.1020284 BTC",
        "0.1020273 BTC",
    ]


def test_cents_still_hold_a_euro_register(tmp_path: Path) -> None:
    """At `price EUR 1.0857 USD` the lunch moves 11.33 EUR, which cents already show."""
    ledger = CHECKING.replace("price BTC 95000.00 USD", "price EUR 1.0857 USD")
    assert _balances(tmp_path, ledger, "Assets:Checking", "-x", "EUR") == [
        "9,210.65 EUR",
        "9,199.32 EUR",
        "9,157.87 EUR",
        "8,927.60 EUR",
    ]


def test_json_and_csv_keep_the_exact_balances(tmp_path: Path) -> None:
    path = write_ledger(tmp_path, CHECKING)
    argv = ["--file", str(path), "report", "register", "Assets:Checking", "-x", "BTC"]

    exact = bea(["--json", *argv], tmp_path)
    data = json.loads(exact.stdout)["data"]
    assert "display_precision" not in data
    assert [row["balance"]["BTC"] for row in data["rows"]][1] == "0.1051336842105263157894736842"

    csv = bea([*argv, "--format", "csv"], tmp_path)
    assert ",BTC,0.1051336842105263157894736842," in csv.stdout
    assert "0.10513," not in csv.stdout
