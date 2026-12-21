"""`bea query` text tables show the ledger's precision, not division noise (w1/325).

The text table sized each currency to the most fractional digits of any value
in the result. Beancount divides a `{{100 USD}}` total cost over 3 units into
a 28-digit per-unit cost, and a `3 EUR @@ 10.00 USD` total into a 28-digit
price, so once one of those was in the rows every USD amount printed 26 or 27
decimals. A product's trailing zeros counted too: `12.50 EUR @ 1.10 USD`
infers `-13.7500 USD`, and every USD amount printed four. A currency now shows
the finer of the precision the ledger writes it in and the meaningful digits
of its values. JSON and CSV keep every digit.

Each column, and within a position its units and its per-unit cost apart, is
sized by its own values (w1/330): one `{191.559998 USD}` lot or a `price`
column's `1.083721 USD` rate printed every USD amount in the table with six
decimals.

A conversion into a currency the ledger only quotes is a quotient too, and a
currency no posting names has no written precision, so `1657.92 EUR` read
`1658 EUR` and `0.0189 BTC` read `0 BTC` (w1/385). Such a currency takes the
reports' two decimals, and a rounded quotient keeps two significant digits.
"""

from __future__ import annotations

import io
import json
from pathlib import Path

import pytest

from bea_engine.query import build_shell
from tests.report_helpers import bea, write_ledger

TOTAL_COST = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank:Checking USD
2026-01-01 open Assets:Broker
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "open"
  Assets:Bank:Checking  10000.00 USD
  Equity:Opening
2026-01-03 * "Lunch"
  Expenses:Food  12.30 USD
  Assets:Bank:Checking
2026-01-05 * "Buy"
  Assets:Broker  3 HOOL {{100 USD}}
  Assets:Bank:Checking  -100.00 USD
2026-01-10 price HOOL 40.00 USD
"""

TOTAL_PRICE = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Expenses:Travel
2026-01-01 open Equity:Opening USD
2026-01-02 * "open"
  Assets:Bank  1000.00 USD
  Equity:Opening
2026-01-03 * "Taxi in Paris"
  Expenses:Travel  3 EUR @@ 10.00 USD
  Assets:Bank
"""

PRODUCT = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Expenses:Travel
2026-01-01 open Liabilities:Card USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "open"
  Assets:Bank  1000.00 USD
  Equity:Opening
2026-01-03 * "Coffee in Paris"
  Expenses:Travel  12.50 EUR @ 1.10 USD
  Liabilities:Card
"""

BY_ACCOUNT = "SELECT account, sum(position), sum(weight) GROUP BY account ORDER BY account"
COST_BY_ACCOUNT = "SELECT account, sum(cost(position)) AS c GROUP BY account ORDER BY account"


def _rows(tmp_path: Path, text: str, *args: str) -> dict[str, list[str]]:
    """The text table's rows, keyed by first cell, each split into its whitespace-separated words."""
    ledger = write_ledger(tmp_path, text)
    result = bea(["--file", str(ledger), "query", *args], tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stderr == ""
    lines = result.stdout.splitlines()
    assert set(lines[1]) <= {"-", " "}, result.stdout
    return {line.split()[0]: line.split()[1:] for line in lines[2:]}


def test_a_total_cost_lot_leaves_every_usd_amount_at_cents(tmp_path: Path) -> None:
    rows = _rows(tmp_path, TOTAL_COST, BY_ACCOUNT)

    assert rows == {
        "Assets:Bank:Checking": ["9887.70", "USD", "9887.70", "USD"],
        "Assets:Broker": ["3", "HOOL", "{", "33.33", "USD}", "100.00", "USD"],
        "Equity:Opening": ["-10000.00", "USD", "-10000.00", "USD"],
        "Expenses:Food": ["12.30", "USD", "12.30", "USD"],
    }


@pytest.mark.parametrize("numberify", [False, True], ids=["amounts", "numberified"])
def test_the_cost_of_a_lot_bought_for_100_usd_reads_100_usd(tmp_path: Path, numberify: bool) -> None:
    rows = _rows(tmp_path, TOTAL_COST, *(["-m"] if numberify else []), COST_BY_ACCOUNT)

    unit = [] if numberify else ["USD"]
    assert rows == {
        "Assets:Bank:Checking": ["9887.70", *unit],
        "Assets:Broker": ["100.00", *unit],
        "Equity:Opening": ["-10000.00", *unit],
        "Expenses:Food": ["12.30", *unit],
    }


def test_a_total_price_reads_at_cents(tmp_path: Path) -> None:
    postings = _rows(tmp_path, TOTAL_PRICE, "SELECT account, position, price, weight WHERE date = 2026-01-03")
    totals = _rows(tmp_path, TOTAL_PRICE, "SELECT account, sum(weight) GROUP BY account ORDER BY account")

    assert postings == {
        "Expenses:Travel": ["3", "EUR", "3.33", "USD", "10.00", "USD"],
        "Assets:Bank": ["-10.00", "USD", "-10.00", "USD"],
    }
    assert totals == {
        "Assets:Bank": ["990.00", "USD"],
        "Equity:Opening": ["-1000.00", "USD"],
        "Expenses:Travel": ["10.00", "USD"],
    }


def test_a_products_trailing_zeros_add_no_decimals(tmp_path: Path) -> None:
    rows = _rows(tmp_path, PRODUCT, "SELECT account, sum(position) GROUP BY account ORDER BY account")

    assert rows == {
        "Assets:Bank": ["1000.00", "USD"],
        "Equity:Opening": ["-1000.00", "USD"],
        "Expenses:Travel": ["12.50", "EUR"],
        "Liabilities:Card": ["-13.75", "USD"],
    }


def test_real_digits_still_show(tmp_path: Path) -> None:
    """A computed value's own digits and a written sub-cent amount keep their decimals."""
    text = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Crypto BTC
2026-01-01 open Expenses:Fees USD
2026-01-01 open Equity:Opening
2026-01-02 * "open"
  Assets:Bank  1000.00 USD
  Equity:Opening
2026-01-02 * "coins"
  Assets:Crypto  0.5 BTC
  Equity:Opening
2026-01-03 * "Fee"
  Expenses:Fees  0.0042 USD
  Assets:Bank
2026-01-10 price BTC 61234.56789012 USD
"""
    converted = _rows(tmp_path, text, "SELECT account, convert(sum(position), 'USD') AS v GROUP BY account")
    written = _rows(tmp_path, text, "SELECT account, sum(position) WHERE account ~ '^(Assets:Bank|Expenses)'")

    assert converted["Assets:Crypto"] == ["30617.28394506", "USD"]
    assert written == {"Assets:Bank": ["999.9958", "USD"], "Expenses:Fees": ["0.0042", "USD"]}


def test_a_whole_dollar_ledger_still_shows_its_half_dollar(tmp_path: Path) -> None:
    text = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "open"
  Assets:Bank  1000 USD
  Equity:Opening
2026-01-03 * "Lunch"
  Expenses:Food  12.5 USD
  Assets:Bank
"""
    rows = _rows(tmp_path, text, "SELECT account, sum(position) GROUP BY account ORDER BY account")

    assert rows == {
        "Assets:Bank": ["987.5", "USD"],
        "Equity:Opening": ["-1000.0", "USD"],
        "Expenses:Food": ["12.5", "USD"],
    }


@pytest.mark.parametrize("numberify", [False, True], ids=["amounts", "numberified"])
def test_json_and_csv_keep_every_digit(tmp_path: Path, numberify: bool) -> None:
    ledger = write_ledger(tmp_path, TOTAL_COST)
    flags = ["-m"] if numberify else []
    shown = bea(["--json", "--file", str(ledger), "query", *flags, COST_BY_ACCOUNT], tmp_path)
    csv = bea(["--file", str(ledger), "query", "--format", "csv", *flags, COST_BY_ACCOUNT], tmp_path)

    assert shown.returncode == csv.returncode == 0, shown.stderr + csv.stderr
    rows = dict(json.loads(shown.stdout)["data"]["rows"])
    broker = rows["Assets:Broker"] if numberify else rows["Assets:Broker"][0]["units"]["number"]
    assert broker == "99.99999999999999999999999999"
    assert "Assets:Broker,99.99999999999999999999999999" in csv.stdout


def test_the_shell_reads_the_precision_again_after_a_reload(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("beanquery.shell.readline", None)
    monkeypatch.setattr("beanquery.shell.INIT_FILENAME", str(tmp_path / "no-init"))
    ledger = write_ledger(tmp_path, TOTAL_COST)
    stream = io.StringIO()
    shell = build_shell(ledger, stream)

    shell.onecmd("SELECT sum(cost(position)) WHERE account = 'Assets:Broker'")
    assert "100.00 USD" in stream.getvalue()

    ledger.write_text(TOTAL_COST + "2026-01-11 balance Assets:Bank:Checking 9887.7000 USD\n")
    shell.onecmd(".reload")
    stream.seek(0)
    stream.truncate()
    shell.onecmd("SELECT sum(cost(position)) WHERE account = 'Assets:Broker'")
    assert "100.0000 USD" in stream.getvalue()


def _cells(tmp_path: Path, text: str, *args: str) -> list[list[str]]:
    """The text table's data rows, each split into its whitespace-separated words."""
    ledger = write_ledger(tmp_path, text)
    result = bea(["--file", str(ledger), "query", *args], tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stderr == ""
    lines = result.stdout.splitlines()
    assert set(lines[1]) <= {"-", " "}, result.stdout
    return [line.split() for line in lines[2:]]


# The purchase's quotient weighs 99.99999999999999999999999999 USD; a coffee
# the same day rides on the residue its cash leg leaves (w1/326).
SAME_DAY = (
    TOTAL_COST
    + """\
2026-01-05 * "Coffee"
  Expenses:Food  4.50 USD
  Assets:Bank:Checking
"""
)


def test_a_sum_that_cancels_a_quotient_prints_zero(tmp_path: Path) -> None:
    """`sum(weight)` over a `{{100 USD}}` purchase is -1E-26 USD: zero, unsigned, and no noise beside it (w1/326)."""
    assert _cells(tmp_path, TOTAL_COST, "SELECT sum(weight)") == [["0.00", "USD"]]
    assert _cells(tmp_path, TOTAL_COST, "SELECT sum(weight), sum(position)") == [
        ["0.00", "USD", "3", "HOOL", "{", "33.33", "USD}", "-100.00", "USD"]
    ]
    by_date = _cells(tmp_path, TOTAL_COST, "SELECT date, sum(weight) GROUP BY date ORDER BY date")
    assert by_date[-1] == ["2026-01-05", "0.00", "USD"]


def test_a_residue_beside_a_real_amount_adds_no_decimals(tmp_path: Path) -> None:
    rows = _cells(tmp_path, SAME_DAY, "SELECT date, sum(weight) WHERE account ~ '^Assets' GROUP BY date ORDER BY date")

    assert rows == [
        ["2026-01-02", "10000.00", "USD"],
        ["2026-01-03", "-12.30", "USD"],
        ["2026-01-05", "-4.50", "USD"],
    ]


def test_a_sums_real_digits_and_a_lone_sub_cent_price_keep_their_decimals(tmp_path: Path) -> None:
    """Only a sum's residue is dropped: a satoshi's dollar value and sub-cent prices are real.

    A price is a lone amount, never a sum, so even ten zeros after the point
    leave its digits alone.
    """
    text = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Penny
2026-01-01 open Assets:Meme
2026-01-01 open Assets:Crypto BTC
2026-01-01 open Equity:Opening
2026-01-02 * "open"
  Assets:Bank  1000.00 USD
  Equity:Opening
2026-01-03 * "Pennies"
  Assets:Penny  1000 PENNY @ 0.0042 USD
  Assets:Bank  -4.20 USD
2026-01-03 * "Meme coins"
  Assets:Meme  1000 MEME @ 0.000000000012 USD
  Assets:Bank
2026-01-04 * "A satoshi"
  Assets:Crypto  0.00000001 BTC
  Equity:Opening
2026-01-10 price BTC 61234.56789012 USD
"""
    converted = _cells(tmp_path, text, "SELECT convert(sum(position), 'USD') WHERE account ~ 'Crypto'")
    prices = _cells(tmp_path, text, "SELECT account, price WHERE account ~ 'Penny|Meme' ORDER BY account")

    assert converted == [["0.0006123456789012", "USD"]]
    assert prices == [["Assets:Meme", "0.000000000012", "USD"], ["Assets:Penny", "0.004200000000", "USD"]]


@pytest.mark.parametrize(
    ("number", "digits"),
    [
        ("-0.00000000000000000000000001", 0),
        ("-4.50000000000000000000000001", 1),
        ("4.49999999999999999999999999", 1),
        ("9.99999999999999999999999999", 0),
        ("0.0006123456789012", 16),
        ("30617.28394506", 8),
        ("0.00000000012", 11),
    ],
)
def test_digits_after_a_run_of_ten_zeros_or_nines_are_residue(number: str, digits: int) -> None:
    from decimal import Decimal

    from bea_engine.query import _before_residue

    value = Decimal(number)
    assert _before_residue(value, -int(value.as_tuple().exponent)) == digits


def test_json_and_csv_keep_the_residue(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, TOTAL_COST)
    shown = bea(["--json", "--file", str(ledger), "query", "SELECT sum(weight)"], tmp_path)
    csv = bea(["--file", str(ledger), "query", "--format", "csv", "SELECT sum(weight)"], tmp_path)

    assert shown.returncode == csv.returncode == 0, shown.stderr + csv.stderr
    assert json.loads(shown.stdout)["data"]["rows"] == [
        [[{"units": {"number": "-0.00000000000000000000000001", "currency": "USD"}, "cost": None}]]
    ]
    assert csv.stdout.splitlines() == ["sum(weight)", "-0.00000000000000000000000001 USD"]


# One lot's per-unit cost and one posting's rate carry six decimals; every
# amount the ledger writes has two (w1/330).
PER_UNIT = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank:Checking USD
2026-01-01 open Assets:Broker
2026-01-01 open Assets:Euro EUR
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "open"
  Assets:Bank:Checking  10000.00 USD
  Equity:Opening
2026-01-03 * "Lunch"
  Expenses:Food  12.30 USD
  Assets:Bank:Checking
2026-01-05 * "Buy AAPL"
  Assets:Broker  10 AAPL {191.559998 USD}
  Assets:Bank:Checking  -1915.60 USD
2026-01-06 * "Buy EUR"
  Assets:Euro  100.00 EUR @ 1.083721 USD
  Assets:Bank:Checking  -108.37 USD
"""

JOURNAL = "SELECT date, account, position, price WHERE account ~ 'Checking|Euro|Food'"


def test_a_lots_per_unit_cost_keeps_its_digits_without_lending_them_to_amounts(tmp_path: Path) -> None:
    rows = _rows(tmp_path, PER_UNIT, "SELECT account, sum(position) GROUP BY account ORDER BY account")

    assert rows == {
        "Assets:Bank:Checking": ["7963.73", "USD"],
        "Assets:Broker": ["10", "AAPL", "{", "191.559998", "USD}"],
        "Assets:Euro": ["100.00", "EUR"],
        "Equity:Opening": ["-10000.00", "USD"],
        "Expenses:Food": ["12.30", "USD"],
    }


def test_a_numberified_column_ignores_the_cost_numberify_drops(tmp_path: Path) -> None:
    rows = _rows(tmp_path, PER_UNIT, "-m", "SELECT account, sum(position) GROUP BY account ORDER BY account")

    assert rows == {
        "Assets:Bank:Checking": ["7963.73"],
        "Assets:Broker": ["10"],
        "Assets:Euro": ["100.00"],
        "Equity:Opening": ["-10000.00"],
        "Expenses:Food": ["12.30"],
    }


@pytest.mark.parametrize("numberify", [False, True], ids=["amounts", "numberified"])
def test_a_price_columns_rate_keeps_its_digits_without_lending_them_to_amounts(tmp_path: Path, numberify: bool) -> None:
    rows = _cells(tmp_path, PER_UNIT, *(["-m"] if numberify else []), JOURNAL)

    usd = [] if numberify else ["USD"]
    eur = [] if numberify else ["EUR"]
    assert rows == [
        ["2026-01-02", "Assets:Bank:Checking", "10000.00", *usd],
        ["2026-01-03", "Expenses:Food", "12.30", *usd],
        ["2026-01-03", "Assets:Bank:Checking", "-12.30", *usd],
        ["2026-01-05", "Assets:Bank:Checking", "-1915.60", *usd],
        ["2026-01-06", "Assets:Euro", "100.00", *eur, "1.083721", *usd],
        ["2026-01-06", "Assets:Bank:Checking", "-108.37", *usd],
    ]


def test_json_keeps_the_lots_cost_and_the_rate_exact(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, PER_UNIT)
    query = "SELECT account, position, price WHERE date >= 2026-01-05"
    shown = bea(["--json", "--file", str(ledger), "query", query], tmp_path)

    assert shown.returncode == 0, shown.stderr
    rows = json.loads(shown.stdout)["data"]["rows"]
    assert rows[0][1] == {
        "units": {"number": "10", "currency": "AAPL"},
        "cost": {"number": "191.559998", "currency": "USD", "date": "2026-01-05", "label": None},
    }
    assert rows[1][1]["units"] == {"number": "-1915.60", "currency": "USD"}
    assert rows[2][2] == {"number": "1.083721", "currency": "USD"}


# A `{{100.00 USD}}` lot of 3, whose cash leg Beancount interpolates from the
# 33.33333333333333333333333333 USD unit cost, then a lot at its own cost
# (w1/334). Bare-number columns printed every digit of that quotient.
BARE = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Assets:Broker
2026-01-01 open Equity:Opening USD
2026-01-01 * "Start"
  Assets:Cash  1000.00 USD
  Equity:Opening
2026-01-02 * "Buy"
  Assets:Broker  3 HOOL {{100.00 USD}}
  Assets:Cash
2026-01-03 * "Buy2"
  Assets:Broker  2 HOOL {40.00 USD}
  Assets:Cash
2026-01-04 price HOOL 41.00 USD
"""

# The purchase spends all of the cash, but for the quotient's residue.
EMPTIED = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Assets:Broker
2026-01-01 open Equity:Opening USD
2026-01-01 * "Start"
  Assets:Cash  100.00 USD
  Equity:Opening
2026-01-02 * "Buy"
  Assets:Broker  3 HOOL {{100.00 USD}}
  Assets:Cash
"""

BARE_JOURNAL = "SELECT date, account, number, cost_number, position"

# The BQL cookbook's "Open lots at own cost" and "Per-lot market value"
# recipes (docs/skills/bql-cookbook.md), verbatim.
OPEN_LOTS = (
    "SELECT account, currency AS commodity, cost_number, cost_date, sum(number) AS units, "
    "sum(number * cost_number) AS cost, cost_currency WHERE cost_number IS NOT NULL "
    "GROUP BY account, commodity, cost_number, cost_date, cost_currency HAVING sum(number) != 0 "
    "ORDER BY account, commodity, cost_date"
)
LOT_MARKET = (
    "SELECT account, currency AS commodity, cost_date, cost_currency, sum(number) AS units, "
    "sum(number * cost_number) AS cost, sum(number(value(position))) AS market, "
    "sum(number(value(position))) - sum(number * cost_number) AS unrealized "
    "WHERE cost_number IS NOT NULL AND currency(value(position)) = cost_currency "
    "GROUP BY account, commodity, cost_date, cost_currency HAVING sum(number) != 0 "
    "ORDER BY account, commodity, cost_date"
)


def test_a_number_column_reads_a_quotient_at_its_other_values_digits(tmp_path: Path) -> None:
    """The cash leg and the unit cost read as their position cells do; `3` and `1000.00` keep their own digits."""
    ledger = write_ledger(tmp_path, BARE)
    result = bea(["--file", str(ledger), "query", BARE_JOURNAL], tmp_path)

    assert result.returncode == 0, result.stdout + result.stderr
    lines = result.stdout.splitlines()
    assert [line.split() for line in lines[2:]] == [
        ["2026-01-01", "Assets:Cash", "1000.00", "1000.00", "USD"],
        ["2026-01-01", "Equity:Opening", "-1000.00", "-1000.00", "USD"],
        ["2026-01-02", "Assets:Broker", "3", "33.33", "3", "HOOL", "{", "33.33", "USD}"],
        ["2026-01-02", "Assets:Cash", "-100.00", "-100.00", "USD"],
        ["2026-01-03", "Assets:Broker", "2", "40.00", "2", "HOOL", "{", "40.00", "USD}"],
        ["2026-01-03", "Assets:Cash", "-80.00", "-80.00", "USD"],
    ]
    # Nor does the quotient's width set the column's: `-1000.00` does.
    assert [len(rule) for rule in lines[1].split()][2:4] == [len("-1000.00"), len("cost_number")]


@pytest.mark.parametrize("numberify", [False, True], ids=["amounts", "numberified"])
def test_a_summed_number_reads_at_cents_beside_its_position(tmp_path: Path, numberify: bool) -> None:
    flags = ["-m"] if numberify else []
    query = "SELECT account, sum(position) AS p, sum(number) AS n GROUP BY account ORDER BY account"
    rows = _rows(tmp_path, BARE, *flags, query)

    if numberify:
        assert rows == {
            "Assets:Broker": ["5", "5"],
            "Assets:Cash": ["820.00", "820.00"],
            "Equity:Opening": ["-1000.00", "-1000.00"],
        }
    else:
        assert rows == {
            "Assets:Broker": ["3", "HOOL", "{", "33.33", "USD}", "2", "HOOL", "{", "40.00", "USD}", "5"],
            "Assets:Cash": ["820.00", "USD", "820.00"],
            "Equity:Opening": ["-1000.00", "USD", "-1000.00"],
        }


def test_the_cookbooks_lot_recipes_read_a_100_usd_lot_as_100_usd(tmp_path: Path) -> None:
    assert _cells(tmp_path, BARE, OPEN_LOTS) == [
        ["Assets:Broker", "HOOL", "33.33", "2026-01-02", "3", "100.00", "USD"],
        ["Assets:Broker", "HOOL", "40.00", "2026-01-03", "2", "80.00", "USD"],
    ]
    assert _cells(tmp_path, BARE, LOT_MARKET) == [
        ["Assets:Broker", "HOOL", "2026-01-02", "USD", "3", "100.00", "123.00", "23.00"],
        ["Assets:Broker", "HOOL", "2026-01-03", "USD", "2", "80.00", "82.00", "2.00"],
    ]


def test_a_pivoted_sum_reads_at_cents(tmp_path: Path) -> None:
    query = (
        "SELECT year, account, sum(number) AS n GROUP BY year, account ORDER BY year, account PIVOT BY account, year"
    )

    assert _rows(tmp_path, BARE, query) == {
        "Assets:Broker": ["5"],
        "Assets:Cash": ["820.00"],
        "Equity:Opening": ["-1000.00"],
    }


def test_an_emptied_account_holds_zero_at_the_ledgers_precision(tmp_path: Path) -> None:
    """A sum that is all residue has no other digits to read at, so it takes the ledger's, without a sign."""
    cash = "SELECT sum(number) AS cash, sum(position) AS p WHERE account = 'Assets:Cash'"

    assert _cells(tmp_path, EMPTIED, cash) == [["0.00", "0.00", "USD"]]
    assert _cells(tmp_path, EMPTIED, "SELECT sum(number) WHERE account = 'Assets:Cash'") == [["0.00"]]
    # An exact zero carrying the quotient's 26 places.
    assert _cells(tmp_path, BARE, "SELECT sum(number(weight)) WHERE narration = 'Buy'") == [["0.00"]]


def test_clean_numbers_keep_their_own_digits(tmp_path: Path) -> None:
    """Counts, units and a lone sub-cent rate are not noise; a summed `convert()` keeps its eight decimals."""
    text = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Meme
2026-01-01 open Assets:Crypto BTC
2026-01-01 open Equity:Opening
2026-01-02 * "open"
  Assets:Bank  1000.00 USD
  Equity:Opening
2026-01-03 * "Meme coins"
  Assets:Meme  1000 MEME @ 0.000000000012 USD
  Assets:Bank
2026-01-04 * "A coin"
  Assets:Crypto  1 BTC
  Equity:Opening
2026-01-10 price BTC 61234.56789012 USD
"""
    assert _cells(tmp_path, BARE, "SELECT count(*) AS c, sum(number) AS n WHERE account = 'Assets:Broker'") == [
        ["2", "5"]
    ]
    assert _cells(tmp_path, text, "SELECT number(price) AS rate WHERE account = 'Assets:Meme'") == [["0.000000000012"]]
    converted = "SELECT sum(number(convert(position, 'USD'))) AS v WHERE account = 'Assets:Crypto'"
    assert _cells(tmp_path, text, converted) == [["61234.56789012"]]


def test_stdin_and_an_output_file_read_the_same_digits(tmp_path: Path) -> None:
    import subprocess
    import sys

    from tests.report_helpers import run_env

    ledger = write_ledger(tmp_path, BARE)
    query = "SELECT account, sum(number) AS n GROUP BY account ORDER BY account"
    piped = subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", str(ledger), "query"],
        env=run_env(tmp_path),
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=300,
        input=query + "\n",
        check=False,
    )
    written = bea(["--file", str(ledger), "query", "-o", "out.txt", query], tmp_path)

    assert piped.returncode == written.returncode == 0, piped.stderr + written.stderr
    for table in (piped.stdout, (tmp_path / "out.txt").read_text()):
        assert [line.split() for line in table.splitlines()[2:]] == [
            ["Assets:Broker", "5"],
            ["Assets:Cash", "820.00"],
            ["Equity:Opening", "-1000.00"],
        ]


def test_json_and_csv_keep_a_numbers_every_digit(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, BARE)
    query = "SELECT number WHERE narration = 'Buy' AND account = 'Assets:Cash'"
    shown = bea(["--json", "--file", str(ledger), "query", query], tmp_path)
    csv = bea(["--file", str(ledger), "query", "--format", "csv", query], tmp_path)

    assert shown.returncode == csv.returncode == 0, shown.stderr + csv.stderr
    assert json.loads(shown.stdout)["data"]["rows"] == [["-99.99999999999999999999999999"]]
    assert csv.stdout.splitlines() == ["number", "-99.99999999999999999999999999"]


def test_the_shell_reads_a_summed_number_at_cents(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("beanquery.shell.readline", None)
    monkeypatch.setattr("beanquery.shell.INIT_FILENAME", str(tmp_path / "no-init"))
    stream = io.StringIO()
    shell = build_shell(write_ledger(tmp_path, EMPTIED), stream)

    shell.onecmd("SELECT sum(number) AS cash WHERE account = 'Assets:Cash'")
    assert stream.getvalue().split()[-1] == "0.00"


@pytest.mark.parametrize(
    ("number", "summed", "digits"),
    [
        ("-99.99999999999999999999999999", False, 0),
        ("33.33333333333333333333333333", True, 0),
        ("820.0000000000000000000000000", True, 0),
        ("23.00000000000000000000000001", True, 0),
        ("-4.50000000000000000000000001", True, 1),
        ("1000.00", False, 2),
        ("1000.00", True, 2),
        ("3", True, 0),
        ("0.000000000012", False, 12),
        ("0.000000000012", True, 0),
    ],
)
def test_a_numbers_meaningful_digits(number: str, summed: bool, digits: int) -> None:
    from decimal import Decimal

    from bea_engine.query import _meaningful_digits

    assert _meaningful_digits(Decimal(number), summed) == digits


# The ledger posts only USD; EUR and BTC are quoted, so a conversion into
# either divides by the quote and runs to the decimal context's full
# precision (w1/385).
QUOTED = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Bank USD
2025-01-01 open Equity:Opening USD
2025-01-01 open Expenses:Rent USD
2025-01-01 open Expenses:Food USD
2025-01-01 price EUR 1.0857 USD
2025-01-01 price BTC 95000.00 USD
2025-01-02 * "Open"
  Assets:Bank  5000.00 USD
  Equity:Opening
2025-01-02 * "Rent"
  Expenses:Rent  1800.00 USD
  Assets:Bank
2025-01-03 * "Food"
  Expenses:Food  25.00 USD
  Assets:Bank
"""

CONVERTED = (
    "SELECT account, sum(position) AS usd, convert(sum(position), 'EUR') AS eur, "
    "convert(sum(position), 'BTC') AS btc WHERE account ~ '^Expenses' GROUP BY account ORDER BY account"
)
IN_BTC = "SELECT account, convert(sum(position), 'BTC') AS btc WHERE account ~ '{}' GROUP BY account ORDER BY account"


def test_a_conversion_into_a_quoted_currency_keeps_its_cents_and_never_reads_zero(tmp_path: Path) -> None:
    """`1658 EUR` dropped the cents the reports keep, and `0 BTC` read as nothing spent (w1/385)."""
    assert _rows(tmp_path, QUOTED, CONVERTED) == {
        "Expenses:Food": ["25.00", "USD", "23.03", "EUR", "0.00026", "BTC"],
        "Expenses:Rent": ["1800.00", "USD", "1657.92", "EUR", "0.01895", "BTC"],
    }
    # Alone, a value keeps two significant digits; beside a smaller one in
    # its currency, it takes the digits that one needs.
    assert _rows(tmp_path, QUOTED, IN_BTC.format("Rent")) == {"Expenses:Rent": ["0.019", "BTC"]}
    assert _rows(tmp_path, QUOTED, IN_BTC.format("Food")) == {"Expenses:Food": ["0.00026", "BTC"]}


def test_a_numberified_conversion_is_not_a_blank_cell(tmp_path: Path) -> None:
    assert _rows(tmp_path, QUOTED, "-m", IN_BTC.format("^Expenses")) == {
        "Expenses:Food": ["0.00026"],
        "Expenses:Rent": ["0.01895"],
    }


def test_a_currency_the_ledger_never_writes_reads_at_two_decimals(tmp_path: Path) -> None:
    """The reports' default for a `--conversion` target; a product that ends in zeros gets it too."""
    text = QUOTED.replace("price EUR 1.0857 USD", "price USD 0.92 EUR")
    query = "SELECT account, convert(sum(position), 'EUR') AS eur WHERE account = 'Expenses:Rent' GROUP BY account"

    assert _rows(tmp_path, text, query) == {"Expenses:Rent": ["1656.00", "EUR"]}


def test_a_number_quotient_keeps_two_significant_digits(tmp_path: Path) -> None:
    share = (
        "SELECT account, sum(number) AS spent, sum(number) / 1825.00 AS share "
        "WHERE account ~ '^Expenses' GROUP BY account ORDER BY account"
    )

    assert _cells(tmp_path, QUOTED, "SELECT getprice('USD', 'BTC') AS usd_in_btc LIMIT 1") == [["0.000011"]]
    assert _rows(tmp_path, QUOTED, share) == {
        "Expenses:Food": ["25.00", "0.014"],
        "Expenses:Rent": ["1800.00", "0.986"],
    }


@pytest.mark.parametrize("numberify", [False, True], ids=["amounts", "numberified"])
def test_json_and_csv_keep_a_conversions_every_digit(tmp_path: Path, numberify: bool) -> None:
    ledger = write_ledger(tmp_path, QUOTED)
    flags = ["-m"] if numberify else []
    shown = bea(["--json", "--file", str(ledger), "query", *flags, IN_BTC.format("^Expenses")], tmp_path)
    csv = bea(["--file", str(ledger), "query", "--format", "csv", *flags, IN_BTC.format("^Expenses")], tmp_path)

    assert shown.returncode == csv.returncode == 0, shown.stderr + csv.stderr
    rows = dict(json.loads(shown.stdout)["data"]["rows"])
    if numberify:
        # Lossless: each cell at the most digits any value in the currency has.
        assert rows == {
            "Expenses:Food": "0.0002631578947368421052631578948",
            "Expenses:Rent": "0.0189473684210526315789473684200",
        }
        assert csv.stdout.splitlines() == [
            "account,btc (BTC)",
            "Expenses:Food,0.0002631578947368421052631578948",
            "Expenses:Rent,0.0189473684210526315789473684200",
        ]
    else:
        assert {account: inventory[0]["units"]["number"] for account, inventory in rows.items()} == {
            "Expenses:Food": "0.0002631578947368421052631578948",
            "Expenses:Rent": "0.01894736842105263157894736842",
        }
        assert csv.stdout.splitlines() == [
            "account,btc",
            "Expenses:Food,0.0002631578947368421052631578948 BTC",
            "Expenses:Rent,0.01894736842105263157894736842 BTC",
        ]


@pytest.mark.parametrize(
    ("number", "places", "summed", "shown"),
    [
        # Quotients that rounding would empty, or leave one digit of.
        ("0.01894736842105263157894736842", 2, False, 3),
        ("0.0002631578947368421052631578948", 2, False, 5),
        ("0.00001052631578947368421052631579", 2, True, 6),
        ("0.3333333333333333333333333333", 0, False, 2),
        # Two significant digits survive already.
        ("1657.916551533572810168554849", 2, False, 2),
        ("33.33333333333333333333333333", 2, False, 2),
        ("-99.99999999999999999999999999", 2, False, 2),
        ("0.9863013698630136986301369863", 2, True, 2),
        # Exact at the places: nothing to keep.
        ("0.03", 2, False, 2),
        ("820.0000000000000000000000000", 2, True, 2),
        # A sum's residue is zero, whatever its digits.
        ("0.00000000000000000000000001", 2, True, 2),
        ("-4.50000000000000000000000001", 2, True, 2),
        ("0.000000000012", 2, True, 2),
        ("0", 2, False, 2),
    ],
)
def test_a_values_significant_places(number: str, places: int, summed: bool, shown: int) -> None:
    from decimal import Decimal

    from bea_engine.query import _significant_places

    assert _significant_places(Decimal(number), places, summed) == shown


# No posting writes a euro amount: the one in the ledger is the cash leg of a
# euro purchase, which Beancount infers (w1/445).
INFERRED_ONLY = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Wise
2026-01-01 open Assets:Broker
2026-01-01 open Equity:Opening
2026-01-01 open Expenses:Rent USD
2026-01-01 price EUR 1.10 USD
2026-01-02 * "Open"
  Assets:Bank  5000.00 USD
  Equity:Opening
2026-01-03 * "Rent"
  Expenses:Rent  1800.00 USD
  Assets:Bank
2026-01-04 * "Buy ETF"
  Assets:Broker  {lot}
  Assets:Wise
"""
IN_EUR = (
    "SELECT account, sum(position) AS units, convert(sum(position), 'EUR') AS eur "
    "WHERE account ~ 'Wise|Yen|Rent' GROUP BY account ORDER BY account"
)


@pytest.mark.parametrize(("cost", "leg"), [("90.05", "-900.50"), ("90.00", "-900.00")])
def test_an_inferred_leg_never_narrows_a_currency_below_the_costs_it_is_written_in(
    tmp_path: Path, cost: str, leg: str
) -> None:
    """`-900.5 EUR` and `1636.4 EUR`: the one euro amount set the euro's digits (w1/445)."""
    text = INFERRED_ONLY.replace("{lot}", f"10 VT {{{cost} EUR}}")

    assert _rows(tmp_path, text, IN_EUR) == {
        "Assets:Wise": [leg, "EUR", leg, "EUR"],
        "Expenses:Rent": ["1800.00", "USD", "1636.36", "EUR"],
    }


def test_a_ledger_that_never_writes_yen_still_prints_an_inferred_whole_yen_leg_whole(tmp_path: Path) -> None:
    text = INFERRED_ONLY.replace("{lot}", "2.5 FUND {10000 JPY}").replace("Assets:Wise", "Assets:Yen")
    query = "SELECT account, sum(position) AS units WHERE account ~ 'Yen' GROUP BY account"

    assert _rows(tmp_path, text, query) == {"Assets:Yen": ["-25000", "JPY"]}


# Converted at the inverse of a EUR quote, 2300.00 USD is
# 2129.629629629629629629629630 EUR: a quotient whose 28th digit is 0. The
# 8250.00 USD beside it ends in 9 (w1/629).
INVERSE_QUOTE = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Savings USD
2026-01-01 open Equity:Opening
2026-01-02 * "Opening"
  Assets:Bank      2300.00 USD
  Assets:Savings   8250.00 USD
  Equity:Opening
2026-01-02 price EUR 1.08 USD
"""
IN_EUR_BY_ACCOUNT = (
    "SELECT account, convert(sum(position), 'EUR') AS eur WHERE account ~ '{}' GROUP BY account ORDER BY account"
)

# 101.00 USD over 2.1 units is 48.09523809523809523809523810 USD a unit.
TOTAL_COST_ENDING_IN_ZERO = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Fund FUND
2026-01-01 open Equity:Opening
2026-01-02 * "Opening"
  Assets:Bank      1000.00 USD
  Equity:Opening
2026-01-03 * "Buy fund"
  Assets:Fund      2.1 FUND {{101.00 USD}}
  Assets:Bank     -101.00 USD
"""


@pytest.mark.parametrize("numberify", [False, True], ids=["amounts", "numberified"])
def test_a_quotient_whose_last_digit_is_zero_reads_at_cents(tmp_path: Path, numberify: bool) -> None:
    """`2129.62962962962962962962963 EUR` widened every EUR row to 23 decimals (w1/629)."""
    flags = ["-m"] if numberify else []
    unit = [] if numberify else ["EUR"]

    assert _rows(tmp_path, INVERSE_QUOTE, *flags, IN_EUR_BY_ACCOUNT.format("Assets")) == {
        "Assets:Bank": ["2129.63", *unit],
        "Assets:Savings": ["7638.89", *unit],
    }
    # Each alone, beside the control whose quotient ends in 9.
    assert _rows(tmp_path, INVERSE_QUOTE, *flags, IN_EUR_BY_ACCOUNT.format("Bank")) == {
        "Assets:Bank": ["2129.63", *unit]
    }
    assert _rows(tmp_path, INVERSE_QUOTE, *flags, IN_EUR_BY_ACCOUNT.format("Savings")) == {
        "Assets:Savings": ["7638.89", *unit]
    }


def test_a_per_unit_cost_whose_last_digit_is_zero_reads_at_cents(tmp_path: Path) -> None:
    """`2.1 FUND { 48.0952380952380952380952381 USD}`, where `{{100.00 USD}}` read `{ 47.62 USD}` (w1/629)."""
    summed = _rows(tmp_path, TOTAL_COST_ENDING_IN_ZERO, "SELECT account, sum(position) GROUP BY 1 ORDER BY 1")
    posted = _cells(tmp_path, TOTAL_COST_ENDING_IN_ZERO, "SELECT position, balance WHERE account = 'Assets:Fund'")

    assert summed["Assets:Fund"] == ["2.1", "FUND", "{", "48.10", "USD}"]
    assert posted == [["2.1", "FUND", "{", "48.10", "USD}", "2.1", "FUND", "{", "48.10", "USD}"]]


@pytest.mark.parametrize("numberify", [False, True], ids=["amounts", "numberified"])
def test_json_and_csv_keep_a_quotients_last_zero(tmp_path: Path, numberify: bool) -> None:
    ledger = write_ledger(tmp_path, INVERSE_QUOTE)
    flags = ["-m"] if numberify else []
    query = IN_EUR_BY_ACCOUNT.format("Bank")
    shown = bea(["--json", "--file", str(ledger), "query", *flags, query], tmp_path)
    csv = bea(["--file", str(ledger), "query", "--format", "csv", *flags, query], tmp_path)

    assert shown.returncode == csv.returncode == 0, shown.stderr + csv.stderr
    cell = json.loads(shown.stdout)["data"]["rows"][0][1]
    assert (cell if numberify else cell[0]["units"]["number"]) == "2129.629629629629629629629630"
    assert csv.stdout.splitlines()[1] == "Assets:Bank,2129.629629629629629629629630" + ("" if numberify else " EUR")


@pytest.mark.parametrize(
    ("number", "summed", "places"),
    [
        ("2129.629629629629629629629630", False, 2),
        ("2129.629629629629629629629630", True, 2),
        ("48.09523809523809523809523810", False, 2),
        ("7638.888888888888888888888889", False, 2),
        # Written values keep their digits, and lose only their trailing zeros.
        ("-13.7500", False, 2),
        ("0.12345000", False, 5),
    ],
)
def test_a_currency_learns_no_digits_from_a_quotient(number: str, summed: bool, places: int) -> None:
    from decimal import Decimal

    from beancount.core.amount import Amount

    from bea_engine.query import _Digits

    digits = _Digits({"USD": 2, "EUR": 2})
    digits.learn(Amount(Decimal(number), "EUR"), summed=summed)

    assert digits.places("EUR") == places


# A salary and a rent of the same order: converted at the inverse of a EUR
# quote, each is a 28-digit quotient, and the checking account's sum of the
# two, 277.777777777777777777777778 EUR, has lost an integer digit (w1/630).
CANCELLED = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Income:Salary USD
2026-01-01 open Expenses:Rent USD
2026-01-02 price EUR 1.08 USD
2026-01-05 * "Salary"
  Assets:Checking   2300.00 USD
  Income:Salary
2026-01-06 * "Rent"
  Expenses:Rent     {rent} USD
  Assets:Checking
"""
SUMMED_IN_EUR = "SELECT account, sum({}) AS eur GROUP BY account ORDER BY account"


@pytest.mark.parametrize("numberify", [False, True], ids=["amounts", "numberified"])
@pytest.mark.parametrize(
    ("rent", "checking", "rent_in_eur"),
    [("2000.00", "277.78", "1851.85"), ("2290.00", "9.26", "2120.37")],
    ids=["one-digit-lost", "three-digits-lost"],
)
def test_a_sum_of_quotients_that_lost_leading_digits_reads_at_cents(
    tmp_path: Path, numberify: bool, rent: str, checking: str, rent_in_eur: str
) -> None:
    """`277.777777777777777777777778 EUR` widened every EUR row to 24 decimals (w1/630)."""
    flags = ["-m"] if numberify else []
    unit = [] if numberify else ["EUR"]
    text = CANCELLED.replace("{rent}", rent)

    assert _rows(tmp_path, text, *flags, SUMMED_IN_EUR.format("convert(position, 'EUR')")) == {
        "Assets:Checking": [checking, *unit],
        "Expenses:Rent": [rent_in_eur, *unit],
        "Income:Salary": ["-2129.63", *unit],
    }


def test_a_summed_number_of_quotients_that_lost_leading_digits_reads_at_cents(tmp_path: Path) -> None:
    text = CANCELLED.replace("{rent}", "2000.00")

    assert _rows(tmp_path, text, SUMMED_IN_EUR.format("number(convert(position, 'EUR'))")) == {
        "Assets:Checking": ["277.78"],
        "Expenses:Rent": ["1851.85"],
        "Income:Salary": ["-2129.63"],
    }


@pytest.mark.parametrize("numberify", [False, True], ids=["amounts", "numberified"])
def test_json_and_csv_keep_a_cancelled_sums_every_digit(tmp_path: Path, numberify: bool) -> None:
    ledger = write_ledger(tmp_path, CANCELLED.replace("{rent}", "2000.00"))
    flags = ["-m"] if numberify else []
    query = SUMMED_IN_EUR.format("convert(position, 'EUR')")
    shown = bea(["--json", "--file", str(ledger), "query", *flags, query], tmp_path)
    csv = bea(["--file", str(ledger), "query", "--format", "csv", *flags, query], tmp_path)

    assert shown.returncode == csv.returncode == 0, shown.stderr + csv.stderr
    cell = dict(json.loads(shown.stdout)["data"]["rows"])["Assets:Checking"]
    assert (cell if numberify else cell[0]["units"]["number"]) == "277.777777777777777777777778"
    assert csv.stdout.splitlines()[1] == "Assets:Checking,277.777777777777777777777778" + ("" if numberify else " EUR")


@pytest.mark.parametrize(
    ("column", "places"),
    [
        # Beside the 28-digit quotients it was summed from.
        (["277.777777777777777777777778", "1851.851851851851851851851852"], 2),
        (["9.259259259259259259259260", "-2129.629629629629629629629630"], 2),
        # In any order, the column's largest known once its last value is in;
        # a value that rounds to nothing keeps two significant digits (w1/385).
        (["0.009259259259259259259260", "-2129.629629629629629629629630"], 4),
        # Real digits end long before a 28-digit quotient of the largest would.
        (["30617.28394506", "-31617.28394506"], 8),
        (["0.0006123456789012", "1000.00"], 16),
    ],
)
def test_a_sums_digits_are_noise_where_a_quotient_of_its_columns_largest_would_end(
    column: list[str], places: int
) -> None:
    from decimal import Decimal

    from beancount.core.amount import Amount

    from bea_engine.query import _Digits

    digits = _Digits({"USD": 2})
    for number in column:
        digits.learn(Amount(Decimal(number), "EUR"), summed=True)

    assert digits.places("EUR") == places


@pytest.mark.parametrize(
    ("number", "largest", "digits"),
    [
        ("277.777777777777777777777778", 3, 0),
        ("277.777777777777777777777778", 2, 24),
        ("0.009259259259259259259260", 3, 0),
        ("30617.28394506", 4, 8),
        ("-4.50000000000000000000000001", 4, 1),
    ],
)
def test_a_summed_numbers_meaningful_digits_beside_its_columns_largest(number: str, largest: int, digits: int) -> None:
    from decimal import Decimal

    from bea_engine.query import _meaningful_digits

    assert _meaningful_digits(Decimal(number), True, largest) == digits
