"""A pair quoted only at zero has no rate back the other way in BQL (w1/386).

bea replaces beanquery's price map with its settled one (w5/556, w5/740),
which left out the reverse key when a zero quote had no inverse. Beancount
answers a missing key with the opposite list *uninverted*, so `price DEAD 0
USD` made `getprice('USD','DEAD')` read 0 and `convert(…, 'DEAD')` of a USD
balance come back empty. Stock `bean-query` and bea's reports call the
reverse rate unknown and leave the balance in its own units.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2025-01-01 open Assets:Broker
2025-01-01 open Assets:Bank USD
2025-01-01 open Equity:Opening
2025-01-02 * "Buy"
  Assets:Broker  10 {c} {{5.00 USD}}
  Assets:Bank   -50.00 USD
2025-01-02 * "Open"
  Assets:Bank   500.00 USD
  Equity:Opening
2025-06-30 price {c} {rate} USD
"""
UNCONVERTED = [{"units": {"number": "450.00", "currency": "USD"}, "cost": None}]


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--json", "--file", str(tmp_path / "main.bean"), *args],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _rows(tmp_path: Path, query: str) -> list[list[object]]:
    result = _bea(tmp_path, "query", query)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)["data"]["rows"]


def _cells(tmp_path: Path, commodity: str, rate: str) -> list[object]:
    (tmp_path / "main.bean").write_text(LEDGER.format(c=commodity, rate=rate), encoding="utf-8")
    query = (
        f"SELECT getprice('{commodity}','USD') AS fwd, getprice('USD','{commodity}') AS rev,"
        f" convert(sum(position), '{commodity}') AS c WHERE account = 'Assets:Bank'"
    )
    [row] = _rows(tmp_path, query)
    return row


# DEAD sorts before USD and ZZZ after it, so the zero lands on either side of
# the settled pair.
@pytest.mark.parametrize("commodity", ["DEAD", "ZZZ"])
def test_a_zero_quote_has_no_reverse_rate(tmp_path: Path, commodity: str) -> None:
    fwd, rev, converted = _cells(tmp_path, commodity, "0")

    assert fwd == "0"
    assert rev is None
    assert converted == UNCONVERTED


def test_a_zero_quote_still_lists_in_the_prices_table(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER.format(c="DEAD", rate="0"), encoding="utf-8")

    rows = _rows(tmp_path, "SELECT date, currency, amount FROM #prices")

    assert rows == [["2025-06-30", "DEAD", {"number": "0", "currency": "USD"}]]


@pytest.mark.parametrize("commodity", ["DEAD", "ZZZ"])
def test_a_non_zero_quote_still_converts_both_ways(tmp_path: Path, commodity: str) -> None:
    fwd, rev, converted = _cells(tmp_path, commodity, "4.00")

    assert fwd == "4.00"
    assert rev == "0.25"
    assert converted == [{"units": {"number": "112.5000", "currency": commodity}, "cost": None}]


def test_a_same_day_reciprocal_pair_settles_as_before(tmp_path: Path) -> None:
    ledger = LEDGER.format(c="EUR", rate="1.20") + "2025-06-30 price USD 0.80 EUR\n"
    (tmp_path / "main.bean").write_text(ledger, encoding="utf-8")

    [[fwd, rev]] = _rows(tmp_path, "SELECT getprice('EUR','USD') AS fwd, getprice('USD','EUR') AS rev LIMIT 1")

    # A tie favors the quote from the alphabetically later currency (w5/740).
    assert fwd == "1.25"
    assert rev == "0.80"
