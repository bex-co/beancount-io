"""A price the ledger declares wins after a byte-order mark or below an ignored line with a `"` (w5/476).

The text scan that finds authored prices missed both: the mark hid a price on
line 1, and a `"` on a line Beancount ignores (an org-mode heading) opened a
string that masked the price below it. The feed's point stayed in force.
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from bea_engine.managed_load import collect_ledger_price_pairs
from tests.test_price import _run_bea
from tests.test_price import feed_server as feed_server

PAIR = ("2026-09-10", "BTC", "USD")
# A later string: the stray `"` above the price pairs with its opening quote.
LATER = '2026-09-12 * "Later"\n'


@pytest.mark.parametrize(
    "text",
    [
        "﻿2026-09-10 price BTC 70000 USD\n",
        '* Prices for the 12" binder\n2026-09-10 price BTC 70000 USD\n' + LATER,
        '# a 27" monitor\n2026-09-10 price BTC 70000 USD\n' + LATER,
        '! flagged "note\n2026-09-10 price BTC 70000 USD\n' + LATER,
        # Stock and the engine keep an indented price as a Price directive
        # (with a syntax error beside it), so it shadows the feed too.
        "  2026-09-10 price BTC 70000 USD\n",
        "\t2026-09-10 price BTC 70000 USD\n",
    ],
    ids=[
        "byte-order-mark",
        "org-heading",
        "hash-line",
        "flag-line",
        "indented",
        "tab-indented",
    ],
)
def test_the_scan_finds_the_authored_price(text: str) -> None:
    assert PAIR in collect_ledger_price_pairs(text)


# Stock's lexer reads a date as `[0-9]{4,}[-/][0-9]+[-/][0-9]+` and needs no
# blank around `price`, so each of these is a price on its date (w31-routine/644).
def test_the_scan_reads_every_price_spelling_stock_reads() -> None:
    text = (
        "2026-12-17 price ITOT 1.00 USD\n2026-12-16price ITOT 2.00 USD\n"
        "2026-12-15 priceITOT 3.00 USD\n02026-12-14 price ITOT 4.00 USD\n"
        "2026-012-011 price ITOT 5.00 USD\n2026-12-10priceUSD 7.00 ITOT\n"
    )
    assert collect_ledger_price_pairs(text) == {
        ("2026-12-17", "ITOT", "USD"),
        ("2026-12-16", "ITOT", "USD"),
        ("2026-12-15", "ITOT", "USD"),
        ("2026-12-14", "ITOT", "USD"),
        ("2026-12-11", "ITOT", "USD"),
        ("2026-12-10", "USD", "ITOT"),
    }


@pytest.mark.parametrize(
    "line",
    [
        "2026-13-05 price ITOT 6 USD",
        "10000-12-14 price ITOT 6 USD",
        "00000-12-14 price ITOT 6 USD",
        "2026-12-99999999999999999999 price ITOT 6 USD",
        "2026-12-14 prices ITOT 6 USD",
    ],
)
def test_the_scan_reads_no_price_stock_refuses(line: str) -> None:
    assert collect_ledger_price_pairs(line + "\n") == set()


def test_a_long_run_of_blanks_after_the_base_is_read_in_linear_time() -> None:
    """Blanks may follow the base or sit in the amount; a long run of them is read once.

    Read as CPU time, with a bound far above the linear scan (a few ms) and far
    below a quadratic one (about 36 s here), so a loaded machine cannot fail it.
    """
    text = "2026-01-01 price ABC" + " " * 100_000 + "x\n2026-01-02 price ABC  USD 5\n2026-01-03 price ABC \t 1 \t EUR\n"
    started = time.process_time()
    pairs = collect_ledger_price_pairs(text)
    assert time.process_time() - started < 1
    assert pairs == {("2026-01-02", "ABC", "USD"), ("2026-01-03", "ABC", "EUR")}


def test_a_price_inside_a_string_is_still_not_one() -> None:
    text = '2026-01-01 note Assets:Cash "first\n2026-09-10 price BTC 70000 USD\n"\n'
    assert PAIR not in collect_ledger_price_pairs(text)


@pytest.mark.parametrize("layout", ["bom-include", "org-heading", "glued"])
def test_the_authored_price_shadows_the_feed(feed_server: str, tmp_path: Path, layout: str) -> None:
    ledger = tmp_path / "main.bean"
    head = f'option "operating_currency" "USD"\ninclude "{feed_server}/prices/BTC-USD"\n'
    tail = (
        "2026-01-01 open Assets:Crypto BTC\n2026-01-01 open Assets:Cash USD\n"
        '2026-01-02 * "Buy BTC"\n  Assets:Crypto  1 BTC {50000 USD}\n  Assets:Cash  -50000 USD\n'
    )
    if layout == "bom-include":
        (tmp_path / "prices.bean").write_bytes(b"\xef\xbb\xbf2026-09-10 price BTC 70000 USD\n")
        ledger.write_text(head + tail + 'include "prices.bean"\n')
    elif layout == "glued":
        # No blank around `price`, and an extra-digit year (w31-routine/644).
        ledger.write_text(head + tail + "02026-09-10priceBTC 70000 USD\n")
    else:
        # As the note placed it: after the include, above the buy's `"Buy BTC"`.
        ledger.write_text(head + '* Prices for the 12" binder\n2026-09-10 price BTC 70000 USD\n' + tail)

    status = _run_bea(tmp_path, feed_server, "--json", "--file", str(ledger), "price", "status")
    assert status.returncode == 0, status.stderr
    assert [source["shadowed_count"] for source in json.loads(status.stdout)["data"]["sources"]] == [1]

    # The feed's 112000 point for the same day gives way to the authored one.
    priced = _run_bea(
        tmp_path, feed_server, "--file", str(ledger), "query", "SELECT getprice('BTC', 'USD', 2026-09-10) AS p LIMIT 1"
    )
    assert priced.returncode == 0, priced.stderr
    assert priced.stdout.split()[-1] == "70000"
