"""Capital Gains names a gain booked in an entry that takes the commodity back in (w1/763).

A reduction without a price was left out without a word wherever the same
commodity came back in: a split and a transfer do that, and so do a lot sold
and bought back, a split with cash for half a share, and a transfer that sells
a part on the way. A year with only such a sale read `No sales.`

`QUIET` and `NAMED` hold the same entries as the hosted report's
`gains-taken-back-in.test.ts`.
"""

from __future__ import annotations

import csv
import io
import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from bea_engine import report
from tests.report_helpers import bea, write_ledger

HEAD = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Bank
2024-01-01 open Assets:Broker
2024-01-01 open Assets:Other
2024-01-01 open Assets:Fund "NONE"
2024-01-01 open Assets:Short "NONE"
2024-01-01 open Assets:Short2 "NONE"
2024-01-01 open Income:Gains
2024-01-01 open Income:Dividends
2024-01-01 open Income:Rounding
2024-01-01 open Expenses:Fees
2024-01-01 open Expenses:Taxes
2024-01-01 open Expenses:Losses
2024-01-01 open Equity:Opening
2024-01-01 open Equity:Rounding
2024-01-01 open Equity:Conversions
"""

# Each entry as the postings that give lots up, bought before it, and the rest of it.
Entry = tuple[list[str], list[str]]
TEN = "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"
DEAR = "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}"
FIFTEEN = "Assets:Broker -15 VTI {90.00 USD, 2024-01-02}"
SHORT = "Assets:Short 5 VTI {100.00 USD, 2024-01-02}"
UNDATED = "Assets:Fund -10 VTI {100.00 USD}"  # a NONE account takes a lot named without its date

# The basis is carried along, whatever else the entry books.
QUIET: dict[str, Entry] = {
    "split": ([TEN], ["Assets:Broker 20 VTI {50.00 USD, 2024-01-02}"]),
    "split, dated anew": ([TEN], ["Assets:Broker 20 VTI {50.00 USD}"]),
    "reverse split": ([TEN], ["Assets:Broker 1 VTI {1000.00 USD, 2024-01-02}"]),
    "split at a rounded cost, on income": (
        [TEN],
        ["Assets:Broker 30 VTI {33.33 USD, 2024-01-02}", "Income:Rounding 0.10 USD"],
    ),
    "split at a rounded cost, on equity": (
        [TEN],
        ["Assets:Broker 30 VTI {33.34 USD, 2024-01-02}", "Equity:Rounding -0.20 USD"],
    ),
    "split into rounded units": (
        ["Assets:Broker -10.123 VTI {45.12 USD, 2024-01-02}"],
        ["Assets:Broker 15.184 VTI {30.0800 USD, 2024-01-02}", "Income:Rounding 0.01504 USD"],
    ),
    "split and a dividend paid out": (
        [TEN],
        ["Assets:Broker 20 VTI {50.00 USD, 2024-01-02}", "Assets:Bank 15.00 USD", "Income:Dividends -15.00 USD"],
    ),
    "split at a rounded cost and a dividend paid out": (
        [TEN],
        ["Assets:Broker 30 VTI {33.33 USD, 2024-01-02}", "Assets:Bank 15.00 USD", "Income:Dividends -14.90 USD"],
    ),
    "split and a dividend reinvested": (
        [TEN],
        [
            "Assets:Broker 20 VTI {50.00 USD, 2024-01-02}",
            "Assets:Broker 0.3 VTI {50.00 USD}",
            "Income:Dividends -15.00 USD",
        ],
    ),
    "transfer": ([TEN], ["Assets:Other 10 VTI {100.00 USD, 2024-01-02}"]),
    "transfer, dated anew": ([TEN], ["Assets:Other 10 VTI {100.00 USD}"]),
    "transfer with a cash fee": (
        [TEN],
        ["Assets:Other 10 VTI {100.00 USD, 2024-01-02}", "Expenses:Fees 5.00 USD", "Assets:Bank -5.00 USD"],
    ),
    "transfer with a fee in shares": (
        [TEN],
        ["Assets:Other 9.9 VTI {100.00 USD, 2024-01-02}", "Expenses:Fees 10.00 USD"],
    ),
    "transfer and a dividend reinvested": (
        [TEN],
        [
            "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
            "Assets:Other 0.1 VTI {150.00 USD}",
            "Income:Dividends -15.00 USD",
        ],
    ),
    "transfer and a dividend, tax withheld": (
        [TEN],
        [
            "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
            "Assets:Bank 8.50 USD",
            "Expenses:Taxes 1.50 USD",
            "Income:Dividends -10.00 USD",
        ],
    ),
    "transfer of two lots": (
        [TEN, DEAR],
        ["Assets:Other 10 VTI {120.00 USD, 2024-02-02}", "Assets:Other 10 VTI {100.00 USD, 2024-01-02}"],
    ),
    "transfer of a short": ([SHORT], ["Assets:Short2 -5 VTI {100.00 USD, 2024-01-02}"]),
    "split of a short": ([SHORT], ["Assets:Short -10 VTI {50.00 USD, 2024-01-02}"]),
    "two lots at their average": ([TEN, DEAR], ["Assets:Broker 20 VTI {110.00 USD, 2024-01-02}"]),
    "return of capital": (
        [TEN],
        ["Assets:Broker 10 VTI {95.00 USD, 2024-01-02}", "Assets:Bank 50.00 USD"],
    ),
    "return of capital, dated anew": ([TEN], ["Assets:Broker 10 VTI {95.00 USD}", "Assets:Bank 50.00 USD"]),
    "return of capital up to the cost": (
        [TEN],
        ["Assets:Broker 10 VTI {0.00 USD, 2024-01-02}", "Assets:Bank 1000.00 USD"],
    ),
    "return of capital and a dividend": (
        [TEN],
        ["Assets:Broker 10 VTI {95.00 USD, 2024-01-02}", "Assets:Bank 70.00 USD", "Income:Dividends -20.00 USD"],
    ),
    "return of capital less a fee": (
        [TEN],
        ["Assets:Broker 10 VTI {95.00 USD, 2024-01-02}", "Assets:Bank 45.00 USD", "Expenses:Fees 5.00 USD"],
    ),
    "return of capital and a dividend, no dates": (
        [UNDATED],
        ["Assets:Fund 10 VTI {95.00 USD}", "Assets:Bank 60.00 USD", "Income:Dividends -10.00 USD"],
    ),
    "spin-off": (
        [TEN],
        ["Assets:Broker 10 VTI {90.00 USD, 2024-01-02}", "Assets:Broker 2 SPN {50.00 USD, 2024-01-02}"],
    ),
    "spin-off with a cash fee": (
        [TEN],
        [
            "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
            "Assets:Broker 2 SPN {50.00 USD, 2024-01-02}",
            "Expenses:Fees 5.00 USD",
            "Assets:Bank -5.00 USD",
        ],
    ),
    "merger": ([TEN], ["Assets:Broker 5 VTX {200.00 USD, 2024-01-02}"]),
    "restated against equity": (
        [TEN],
        ["Assets:Broker 10 VTI {150.00 USD, 2024-01-02}", "Equity:Opening -500.00 USD"],
    ),
    "carried into another cost currency": (
        [TEN],
        ["Assets:Other 10 VTI {90.00 EUR}", "Equity:Conversions 1000.00 USD", "Equity:Conversions -900.00 EUR"],
    ),
    "carried into another cost currency, with a cash fee": (
        [TEN],
        [
            "Assets:Other 10 VTI {90.00 EUR}",
            "Equity:Conversions 1000.00 USD",
            "Equity:Conversions -900.00 EUR",
            "Expenses:Fees 5.00 USD",
            "Assets:Bank -5.00 USD",
        ],
    ),
    "split of a small position, dated anew, with a cash fee": (
        ["Assets:Broker -10 VTI {1.00 USD, 2024-01-02}"],
        ["Assets:Broker 20 VTI {0.50 USD}", "Expenses:Fees 4.95 USD", "Assets:Bank -4.95 USD"],
    ),
    "split at a cost rounded to a whole number": (
        ["Assets:Broker -10 VTI {100 USD, 2024-01-02}"],
        ["Assets:Broker 30 VTI {33 USD, 2024-01-02}", "Income:Rounding 10 USD"],
    ),
    "reverse split of two lots into one and a large dividend": (
        [TEN, DEAR],
        ["Assets:Broker 16 VTI {137.50 USD, 2024-01-02}", "Assets:Bank 300.00 USD", "Income:Dividends -300.00 USD"],
    ),
    "brought back at its cost, which is also its price, and a dividend": (
        [TEN],
        [
            "Assets:Broker 10 VTI {100.00 USD, 2024-01-02} @ 100.00 USD",
            "Assets:Bank 15.00 USD",
            "Income:Dividends -15.00 USD",
        ],
    ),
    "return of capital and a dividend reinvested in another fund": (
        [TEN],
        [
            "Assets:Broker 10 VTI {95.00 USD, 2024-01-02}",
            "Assets:Broker 0.2 BND {75.00 USD}",
            "Assets:Bank 50.00 USD",
            "Income:Dividends -15.00 USD",
        ],
    ),
    "spin-off at a rounded cost": (
        [TEN],
        [
            "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
            "Assets:Broker 3 SPN {33.33 USD, 2024-01-02}",
            "Income:Rounding 0.01 USD",
        ],
    ),
    "two lots at their average and a dividend": (
        [TEN, DEAR],
        ["Assets:Broker 20 VTI {110.00 USD, 2024-01-02}", "Assets:Bank 9.00 USD", "Income:Dividends -9.00 USD"],
    ),
    "return of capital on two lots and a dividend": (
        [TEN, "Assets:Broker -10 VTI {1.00 USD, 2024-02-02}"],
        [
            "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
            "Assets:Broker 10 VTI {0.90 USD, 2024-02-02}",
            "Assets:Bank 121.00 USD",
            "Income:Dividends -20.00 USD",
        ],
    ),
    "return of capital on two lots, one dated anew, and a dividend": (
        [TEN, DEAR],
        [
            "Assets:Broker 10 VTI {95.00 USD, 2024-01-02}",
            "Assets:Broker 10 VTI {114.00 USD}",
            "Assets:Bank 130.00 USD",
            "Income:Dividends -20.00 USD",
        ],
    ),
    "spin-off from two lots and a dividend reinvested": (
        [TEN, DEAR],
        [
            "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
            "Assets:Broker 10 VTI {108.00 USD, 2024-02-02}",
            "Assets:Broker 2 SPN {110.00 USD, 2024-01-02}",
            "Assets:Broker 0.1 VTI {150.00 USD}",
            "Income:Dividends -15.00 USD",
        ],
    ),
    "ticker change and a dividend reinvested under the old one": (
        [TEN],
        [
            "Assets:Broker 10 VTX {100.00 USD, 2024-01-02}",
            "Assets:Broker 0.1 VTI {150.00 USD}",
            "Income:Dividends -15.00 USD",
        ],
    ),
    "reverse split, dated anew, beside a priced sale": (
        [TEN, "Assets:Broker -5 VTI {100.00 USD, 2024-01-02} @ 300.00 USD"],
        ["Assets:Broker 5 VTI {200.00 USD}", "Assets:Bank 1500.00 USD", "Income:Gains -1000.00 USD"],
    ),
    "reverse split, dated anew, beside a priced sale at a loss": (
        [TEN, "Assets:Broker -10 VTI {100.00 USD, 2024-01-02} @ 20.00 USD"],
        ["Assets:Broker 5 VTI {200.00 USD}", "Assets:Bank 200.00 USD", "Expenses:Losses 800.00 USD"],
    ),
    "transfer with a fee in shares beside a priced sale at a rounded gain": (
        [TEN, "Assets:Broker -3 VTI {100.00 USD, 2024-01-02} @ 110.333 USD"],
        [
            "Assets:Other 9.9 VTI {100.00 USD, 2024-01-02}",
            "Expenses:Fees 10.00 USD",
            "Assets:Bank 331.00 USD",
            "Income:Gains -31.00 USD",
        ],
    ),
    "a part written off against equity beside a priced sale at a rounded loss": (
        [TEN, "Assets:Broker -3 VTI {100.00 USD, 2024-01-02} @ 90.334 USD"],
        [
            "Assets:Broker 9.5 VTI {95.00 USD, 2024-01-02}",
            "Equity:Opening 97.50 USD",
            "Assets:Bank 271.00 USD",
            "Expenses:Losses 29.00 USD",
        ],
    ),
    "transfer beside a priced sale": (
        ["Assets:Broker -4 VTI {100.00 USD, 2024-01-02}", "Assets:Broker -6 VTI {100.00 USD, 2024-01-02} @ 150.00 USD"],
        ["Assets:Other 4 VTI {100.00 USD, 2024-01-02}", "Assets:Bank 900.00 USD", "Income:Gains -300.00 USD"],
    ),
}

# A gain or a loss on the lots is booked, so each lot given up without a price is named, with what became of it.
NAMED: dict[str, tuple[str, Entry]] = {
    "bought back at a gain": (
        "bought_back",
        ([TEN], ["Assets:Broker 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"]),
    ),
    "bought back at a gain, the lot's date kept": (
        "bought_back",
        ([TEN], ["Assets:Broker 10 VTI {150.00 USD, 2024-01-02}", "Income:Gains -500.00 USD"]),
    ),
    "bought back at a gain, no dates": (
        "bought_back",
        ([UNDATED], ["Assets:Fund 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"]),
    ),
    "bought back at a loss": (
        "bought_back",
        ([TEN], ["Assets:Broker 10 VTI {80.00 USD}", "Income:Gains 200.00 USD"]),
    ),
    "bought back at a loss, on an expense": (
        "bought_back",
        ([TEN], ["Assets:Broker 10 VTI {80.00 USD}", "Expenses:Losses 200.00 USD"]),
    ),
    "bought back in another account": (
        "bought_back",
        ([TEN], ["Assets:Other 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"]),
    ),
    "bought back in another account at a loss": (
        "bought_back",
        ([TEN], ["Assets:Other 10 VTI {80.00 USD}", "Expenses:Losses 200.00 USD"]),
    ),
    "bought back at another price than sold": (
        "bought_back",
        ([TEN], ["Assets:Broker 10 VTI {150.00 USD}", "Assets:Bank -10.00 USD", "Income:Gains -490.00 USD"]),
    ),
    "bought back with a fee": (
        "bought_back",
        (
            [TEN],
            [
                "Assets:Broker 10 VTI {150.00 USD}",
                "Expenses:Fees 5.00 USD",
                "Assets:Bank -5.00 USD",
                "Income:Gains -500.00 USD",
            ],
        ),
    ),
    "bought back, prices on both sides of the cost": (
        "bought_back",
        ([TEN], ["Assets:Broker 10 VTI {99.00 USD}", "Assets:Bank 30.00 USD", "Income:Gains -20.00 USD"]),
    ),
    "bought back at a higher price than sold, the lot's date kept": (
        "bought_back",
        (
            [TEN],
            ["Assets:Broker 10 VTI {150.00 USD, 2024-01-02}", "Assets:Bank -100.00 USD", "Income:Gains -400.00 USD"],
        ),
    ),
    "bought back at a lower price than sold at a loss, the lot's date kept": (
        "bought_back",
        (
            [TEN],
            ["Assets:Broker 10 VTI {80.00 USD, 2024-01-02}", "Assets:Bank 10.00 USD", "Expenses:Losses 190.00 USD"],
        ),
    ),
    "sold at a loss and bought back above the cost, the lot's date kept": (
        "bought_back",
        (
            [TEN],
            ["Assets:Broker 10 VTI {101.00 USD, 2024-01-02}", "Assets:Bank -30.00 USD", "Income:Gains 20.00 USD"],
        ),
    ),
    "bought back for a little more": (
        "bought_back",
        (
            ["Assets:Broker -10.00 VTI {100.00 USD, 2024-01-02}"],
            ["Assets:Broker 10.00 VTI {100.05 USD}", "Income:Gains -0.50 USD"],
        ),
    ),
    "two funds, one at a gain and one at a loss": (
        "bought_back",
        (
            [TEN, "Assets:Broker -10 BND {95.00 USD, 2024-01-02}"],
            ["Assets:Broker 10 VTI {150.00 USD}", "Assets:Broker 10 BND {50.00 USD}", "Income:Gains -50.00 USD"],
        ),
    ),
    "fewer bought back": (
        "bought_back",
        ([TEN], ["Assets:Broker 8 VTI {150.00 USD}", "Assets:Bank 300.00 USD", "Income:Gains -500.00 USD"]),
    ),
    "fewer bought back at the whole cost": (
        "bought_back",
        ([TEN], ["Assets:Broker 8 VTI {125.00 USD}", "Assets:Bank 250.00 USD", "Income:Gains -250.00 USD"]),
    ),
    "a loss beside a larger dividend": (
        "bought_back",
        (
            [TEN],
            [
                "Assets:Broker 10 VTI {98.00 USD, 2024-01-02}",
                "Assets:Bank 50.00 USD",
                "Income:Dividends -50.00 USD",
                "Income:Gains 20.00 USD",
            ],
        ),
    ),
    "given up in two postings": (
        "bought_back",
        (
            ["Assets:Broker -4 VTI {100.00 USD, 2024-01-02}", "Assets:Broker -6 VTI {100.00 USD, 2024-01-02}"],
            ["Assets:Broker 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"],
        ),
    ),
    "two lots bought back as one": (
        "bought_back",
        ([TEN, DEAR], ["Assets:Broker 20 VTI {150.00 USD}", "Income:Gains -800.00 USD"]),
    ),
    "half of it priced": (
        "bought_back",
        (
            [
                "Assets:Broker -5 VTI {100.00 USD, 2024-01-02} @ 150.00 USD",
                "Assets:Broker -5 VTI {100.00 USD, 2024-01-02}",
            ],
            ["Assets:Broker 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"],
        ),
    ),
    "a short covered and opened again": (
        "bought_back",
        ([SHORT], ["Assets:Short -5 VTI {80.00 USD}", "Income:Gains -100.00 USD"]),
    ),
    "a short covered and opened again at a loss": (
        "bought_back",
        ([SHORT], ["Assets:Short -5 VTI {130.00 USD}", "Expenses:Losses 150.00 USD"]),
    ),
    "split with cash for half a share": (
        "in_part",
        (
            [FIFTEEN],
            ["Assets:Broker 22 VTI {60.00 USD, 2024-01-02}", "Assets:Bank 35.00 USD", "Income:Gains -5.00 USD"],
        ),
    ),
    "split with cash for half a share, dated anew": (
        "in_part",
        ([FIFTEEN], ["Assets:Broker 22 VTI {60.00 USD}", "Assets:Bank 35.00 USD", "Income:Gains -5.00 USD"]),
    ),
    "split with cash for half a share at a loss": (
        "in_part",
        (
            [FIFTEEN],
            ["Assets:Broker 22 VTI {60.00 USD, 2024-01-02}", "Assets:Bank 25.00 USD", "Expenses:Losses 5.00 USD"],
        ),
    ),
    "large split with cash for half a share": (
        "in_part",
        (
            ["Assets:Broker -1001 VTI {15.00 USD, 2024-01-02}"],
            ["Assets:Broker 1501 VTI {10.00 USD, 2024-01-02}", "Assets:Bank 6.00 USD", "Income:Gains -1.00 USD"],
        ),
    ),
    "large split with cash for half a share, beside a purchase": (
        "in_part",
        (
            ["Assets:Broker -1001 VTI {15.00 USD, 2024-01-02}"],
            [
                "Assets:Broker 1501 VTI {10.00 USD, 2024-01-02}",
                "Assets:Broker 5 VTI {12.00 USD}",
                "Assets:Bank -54.00 USD",
                "Income:Gains -1.00 USD",
            ],
        ),
    ),
    "stock dividend with cash for half a share, dated anew": (
        "in_part",
        (
            ["Assets:Broker -250 VTI {168.00 USD, 2024-01-02}"],
            ["Assets:Broker 262 VTI {160.00 USD}", "Assets:Bank 120.00 USD", "Income:Gains -40.00 USD"],
        ),
    ),
    "stock dividend with cash for its only fraction at a loss": (
        "in_part",
        (
            [TEN],
            ["Assets:Broker 10 VTI {95.24 USD, 2024-01-02}", "Assets:Bank 40.00 USD", "Income:Gains 7.60 USD"],
        ),
    ),
    "split of a fund with some units sold": (
        "in_part",
        (
            [TEN],
            ["Assets:Broker 19.5 VTI {50.00 USD, 2024-01-02}", "Assets:Bank 40.00 USD", "Income:Gains -15.00 USD"],
        ),
    ),
    "reverse split with cash for half a share": (
        "in_part",
        (
            ["Assets:Broker -100 VTI {10.00 USD, 2024-01-02}"],
            ["Assets:Broker 12 VTI {80.00 USD, 2024-01-02}", "Assets:Bank 45.00 USD", "Income:Gains -5.00 USD"],
        ),
    ),
    "one of ten sold in a transfer": (
        "in_part",
        (
            [TEN],
            ["Assets:Other 9 VTI {100.00 USD, 2024-01-02}", "Assets:Bank 150.00 USD", "Income:Gains -50.00 USD"],
        ),
    ),
    "one of ten sold in a transfer, dated anew": (
        "in_part",
        ([TEN], ["Assets:Other 9 VTI {100.00 USD}", "Assets:Bank 150.00 USD", "Income:Gains -50.00 USD"]),
    ),
    "a transfer fee in shares at their value": (
        "in_part",
        (
            [TEN],
            ["Assets:Other 9.9 VTI {100.00 USD, 2024-01-02}", "Expenses:Fees 15.00 USD", "Income:Gains -5.00 USD"],
        ),
    ),
    "spin-off with cash for a fraction": (
        "in_part",
        (
            [TEN],
            [
                "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
                "Assets:Broker 2 SPN {45.00 USD, 2024-01-02}",
                "Assets:Bank 12.00 USD",
                "Income:Gains -2.00 USD",
            ],
        ),
    ),
    "distribution above the cost": (
        "distribution",
        (
            ["Assets:Broker -10 VTI {3.00 USD, 2024-01-02}"],
            ["Assets:Broker 10 VTI {0.00 USD, 2024-01-02}", "Assets:Bank 50.00 USD", "Income:Gains -20.00 USD"],
        ),
    ),
    "bought back in another currency": (
        "sold",
        (
            [TEN],
            [
                "Assets:Other 10 VTI {130.00 EUR}",
                "Equity:Conversions 1500.00 USD",
                "Equity:Conversions -1300.00 EUR",
                "Income:Gains -500.00 USD",
            ],
        ),
    ),
    "bought back in another currency, the gain in it": (
        "sold",
        (
            [TEN],
            [
                "Assets:Other 10 VTI {130.00 EUR}",
                "Equity:Conversions 1000.00 USD",
                "Equity:Conversions -900.00 EUR",
                "Income:Gains -400.00 EUR",
            ],
        ),
    ),
}

# One lot, the first given up here, books a gain beside another that carries its basis along.
PARTLY: dict[str, tuple[str, Entry]] = {
    "one lot sold, the other moved": (
        "sold",
        (
            [DEAR, TEN],
            [
                "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
                "Assets:Bank 1300.00 USD",
                "Income:Gains -100.00 USD",
            ],
        ),
    ),
    "one lot sold at a loss, the other moved": (
        "sold",
        (
            [DEAR, TEN],
            [
                "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
                "Assets:Bank 1100.00 USD",
                "Expenses:Losses 100.00 USD",
            ],
        ),
    ),
    "one lot sold, one of the same cost moved": (
        "sold",
        (
            [TEN, "Assets:Broker -10 VTI {100.00 USD, 2024-02-02}"],
            [
                "Assets:Other 10 VTI {100.00 USD, 2024-02-02}",
                "Assets:Bank 1500.00 USD",
                "Income:Gains -500.00 USD",
            ],
        ),
    ),
    "split of two lots with cash for half a share of one": (
        "in_part",
        (
            ["Assets:Broker -15 VTI {90.00 USD, 2024-02-02}", "Assets:Broker -10 VTI {90.00 USD, 2024-01-02}"],
            [
                "Assets:Broker 15 VTI {60.00 USD, 2024-01-02}",
                "Assets:Broker 22 VTI {60.00 USD, 2024-02-02}",
                "Assets:Bank 35.00 USD",
                "Income:Gains -5.00 USD",
            ],
        ),
    ),
    "distribution above the cost of one lot": (
        "distribution",
        (
            ["Assets:Broker -10 VTI {3.00 USD, 2024-02-02}", TEN],
            [
                "Assets:Broker 10 VTI {95.00 USD, 2024-01-02}",
                "Assets:Broker 10 VTI {0.00 USD, 2024-02-02}",
                "Assets:Bank 100.00 USD",
                "Income:Gains -20.00 USD",
            ],
        ),
    ),
    "split of one fund, another bought back": (
        "bought_back",
        (
            ["Assets:Broker -10 BND {80.00 USD, 2024-01-02}", TEN],
            [
                "Assets:Broker 20 VTI {50.00 USD, 2024-01-02}",
                "Assets:Broker 10 BND {90.00 USD}",
                "Income:Gains -100.00 USD",
            ],
        ),
    ),
}

DATE = re.compile(r"\d{4}-\d\d-\d\d")


def _txn(day: str, *legs: str) -> str:
    return f'{day} * "x"\n' + "".join(f"  {leg}\n" for leg in legs)


def _day(lot: str) -> str:
    """The day the lot was bought."""
    found = DATE.search(lot)
    return found[0] if found else "2024-01-02"


def _bought(given: list[str]) -> str:
    """The purchases, or short sales, of the lots that the postings give up."""
    text = ""
    for leg in given:
        account, units, commodity, lot = leg.split(" @ ")[0].split(" ", 3)
        text += _txn(_day(lot), f"{account} {-Decimal(units)} {commodity} {lot}", "Equity:Opening")
    return text


def _answer(tmp_path: Path, text: str, **options: Any) -> dict[str, Any]:
    return report.answer(write_ledger(tmp_path, text), "capital-gains", **options)


def _named(answer: dict[str, Any]) -> list[tuple[int, str, str, str, str]]:
    """Each reduction the report names: its line, account, units, commodity and lot."""
    return [
        (
            item["line"],
            item["account"],
            str(item["quantity"]["number"]),
            item["commodity"],
            f"{{{item['cost']['number']} {item['cost']['currency']}, {item['acquired']}}}",
        )
        for item in answer["unpriced_reductions"]
    ]


def _expected(line: int, *legs: str) -> list[tuple[int, str, str, str, str]]:
    """The same for the postings that give the lots up."""
    split = (leg.split(" ", 3) for leg in legs)
    return [
        (line, account, units.removeprefix("-"), commodity, f"{lot.split(',')[0].rstrip('}')}, {_day(lot)}}}")
        for account, units, commodity, lot in split
    ]


@pytest.mark.parametrize("entry", QUIET.values(), ids=QUIET)
def test_an_entry_that_carries_its_basis_along_is_not_named(tmp_path: Path, entry: Entry) -> None:
    given, rest = entry
    answer = _answer(tmp_path, HEAD + _bought(given) + _txn("2025-06-02", *given, *rest))
    assert answer["unpriced_reductions"] == []
    assert len(answer["rows"]) == sum(" @ " in leg for leg in given)


@pytest.mark.parametrize(("kind", "entry"), NAMED.values(), ids=NAMED)
def test_an_entry_that_books_a_gain_on_its_lots_is_named(tmp_path: Path, kind: str, entry: Entry) -> None:
    given, rest = entry
    before = HEAD + _bought(given)
    answer = _answer(tmp_path, before + _txn("2025-06-02", *given, *rest))
    unpriced = [leg for leg in given if " @ " not in leg]
    assert _named(answer) == _expected(before.count("\n") + 1, *unpriced)
    assert answer["unpriced_kinds"] == [kind] * len(unpriced)
    assert len(answer["rows"]) == len(given) - len(unpriced)


@pytest.mark.parametrize("name", [name for name, (_, (_, rest)) in NAMED.items() if rest[-1].endswith(" USD")])
def test_a_gain_leg_left_blank_reads_as_the_typed_one(tmp_path: Path, name: str) -> None:
    _, (given, rest) = NAMED[name]
    before = HEAD + _bought(given)
    typed = _answer(tmp_path, before + _txn("2025-06-02", *given, *rest))
    blank = _answer(tmp_path, before + _txn("2025-06-02", *given, *rest[:-1], rest[-1].split()[0]))
    assert typed["unpriced_reductions"]
    for key in ("unpriced_reductions", "unpriced_kinds", "rows"):
        assert blank[key] == typed[key]


@pytest.mark.parametrize(("kind", "entry"), PARTLY.values(), ids=PARTLY)
def test_only_the_lot_that_books_a_gain_is_named(tmp_path: Path, kind: str, entry: Entry) -> None:
    given, rest = entry
    before = HEAD + _bought(given)
    answer = _answer(tmp_path, before + _txn("2025-06-02", *given, *rest))
    assert _named(answer) == _expected(before.count("\n") + 1, given[0])
    assert answer["unpriced_kinds"] == [kind]


def test_a_sale_beside_an_undone_one_is_named_and_the_undone_one_keeps_its_row(tmp_path: Path) -> None:
    """The priced leg takes January's sale back; the unpriced one beside it is a sale of its own."""
    lot = "{100.00 USD, 2024-01-02}"
    before = (
        HEAD
        + _bought([TEN])
        + _txn("2025-01-15", f"Assets:Broker -5 VTI {lot} @ 150.00 USD", "Assets:Bank 750.00 USD", "Income:Gains")
    )
    answer = _answer(
        tmp_path,
        before
        + _txn(
            "2025-06-02",
            f"Assets:Broker 5 VTI {lot} @ 150.00 USD",
            f"Assets:Broker -3 VTI {lot}",
            "Assets:Bank -270.00 USD",
            "Income:Gains",
        ),
    )
    assert [(str(row["quantity"]["number"]), row["gain"]["number"]) for row in answer["rows"]] == [
        ("5", Decimal(250)),
        ("-5", Decimal(-250)),
    ]
    assert _named(answer) == _expected(before.count("\n") + 1, f"Assets:Broker -3 VTI {lot}")
    assert answer["unpriced_kinds"] == ["sold"]


HARVEST = _txn("2025-06-02", TEN, "Assets:Broker 10 VTI {150.00 USD}", "Income:Gains")


def test_units_sold_and_bought_back_are_taken_back_by_a_later_entry(tmp_path: Path) -> None:
    """An undone sale has a row of its own (w1/733), and one without a price is a sale too."""
    undone = _txn(
        "2025-06-03",
        "Assets:Broker 10 VTI {100.00 USD, 2024-01-02} @ 150.00 USD",
        "Assets:Bank -1500.00 USD",
        "Income:Gains",
    )
    answer = _answer(tmp_path, HEAD + _bought([TEN]) + HARVEST + undone)
    assert [(row["quantity"]["number"], row["gain"]["number"]) for row in answer["rows"]] == [(-10, -500)]
    assert answer["unpriced_kinds"] == ["bought_back"]


def test_units_sold_in_part_are_not_taken_back_as_one_sale(tmp_path: Path) -> None:
    """Of the 15 units a split with cash gives up only a third of one was sold, so units put in later are new."""
    given, rest = NAMED["split with cash for half a share"][1]
    put_in = _txn(
        "2025-06-03",
        "Assets:Broker 15 VTI {90.00 USD, 2024-01-02} @ 91.00 USD",
        "Assets:Bank -1365.00 USD",
        "Income:Gains",
    )
    answer = _answer(tmp_path, HEAD + _bought(given) + _txn("2025-06-02", *given, *rest) + put_in)
    assert answer["rows"] == [] and answer["unpriced_kinds"] == ["in_part"]


def test_an_undone_harvest_is_not_said_to_book_no_gain(tmp_path: Path) -> None:
    """Its second entry gives back the lot the first bought, as an undone purchase does, and the gain with it."""
    undone = _txn(
        "2025-06-03",
        "Assets:Broker -10 VTI {150.00 USD, 2025-06-02}",
        "Assets:Broker 10 VTI {100.00 USD, 2024-01-02}",
        "Income:Gains",
    )
    answer = _answer(tmp_path, HEAD + _bought([TEN]) + HARVEST + undone)
    assert answer["unpriced_kinds"] == ["bought_back", "bought_back"] and answer["undone_purchases"] == []


MOVED = _txn("2025-06-02", TEN, "Assets:Other 10 VTI {150.00 USD}", "Income:Gains")


@pytest.mark.parametrize(
    ("options", "listed"),
    [
        ({"account": "Assets:Broker"}, 1),
        ({"account": "Assets:Other"}, 0),
        ({"time": "2025"}, 1),
        ({"time": "2024"}, 0),
        ({"from_date": "2025-06-02", "to_date": "2025-06-02"}, 1),
        ({"from_date": "2025-06-03"}, 0),
        ({"to_date": "2025-06-01"}, 0),
    ],
    ids=str,
)
def test_the_filters_narrow_the_named_reductions(tmp_path: Path, options: dict[str, str], listed: int) -> None:
    ledger = write_ledger(tmp_path, HEAD + _bought([TEN]) + MOVED)
    args = [f"--{name.replace('_', '-')}={value}" for name, value in options.items()]
    proc = bea(["--file", str(ledger), "--json", "report", "capital-gains", *args], tmp_path)
    assert proc.returncode == 0, proc.stderr
    assert len(json.loads(proc.stdout)["data"]["unpriced_reductions"]) == listed


def test_text_json_and_csv_name_a_year_of_such_entries_alone(tmp_path: Path) -> None:
    """A lot sold and bought back, and a split with cash for half a share: the year said `No sales.`"""
    split = "Assets:Other -15 VTI {90.00 USD, 2024-01-02}"
    before = HEAD + _bought([TEN, split]) + HARVEST
    ledger = write_ledger(
        tmp_path,
        before
        + _txn(
            "2025-07-01",
            split,
            "Assets:Other 22 VTI {60.00 USD, 2024-01-02}",
            "Assets:Bank 35.00 USD",
            "Income:Gains",
        ),
    )
    first, second = before.count("\n") - 3, before.count("\n") + 1
    argv = ["--file", str(ledger), "report", "capital-gains", "--time", "2025"]

    text = bea(argv, tmp_path)
    assert (text.returncode, text.stderr) == (0, "")
    assert "No priced sales." in text.stdout and "No sales." not in text.stdout
    assert (
        f"1 lot reduction without a price books a gain or a loss that is not counted: {ledger}:{first} (if the lot was "
        "sold and bought back, add @ PRICE, the price it was sold at, to the posting that gives it up)."
    ) in text.stdout
    # No price there: it would report the whole split as sold.
    assert (
        "1 lot reduction without a price books a gain or a loss on a part of it that is not counted: "
        f"{ledger}:{second} (a price there would report all of it as sold: record the split or the move whole, any "
        "fraction included, then sell that part @ PRICE in an entry of its own)."
    ) in text.stdout

    data = json.loads(bea(["--json", *argv], tmp_path).stdout)["data"]
    assert data["rows"] == []
    assert data["unpriced_reductions"] == [
        {
            "date": "2025-06-02",
            "file": str(ledger),
            "line": first,
            "account": "Assets:Broker",
            "commodity": "VTI",
            "acquired": "2024-01-02",
            "label": None,
            "quantity": {"number": "10", "currency": "VTI"},
            "cost": {"number": "100.00", "currency": "USD"},
        },
        {
            "date": "2025-07-01",
            "file": str(ledger),
            "line": second,
            "account": "Assets:Other",
            "commodity": "VTI",
            "acquired": "2024-01-02",
            "label": None,
            "quantity": {"number": "15", "currency": "VTI"},
            "cost": {"number": "90.00", "currency": "USD"},
        },
    ]
    assert "unpriced_kinds" not in data

    rows = list(csv.DictReader(io.StringIO(bea([*argv, "--format", "csv"], tmp_path).stdout)))
    assert [(row["unpriced_at"], row["quantity"], row["gain"]) for row in rows] == [
        (f"{ledger}:{first}", "10", ""),
        (f"{ledger}:{second}", "15", ""),
    ]


def test_each_kind_is_counted_and_told_its_own_way_on(tmp_path: Path) -> None:
    """Two of each kind, so that every sentence has its plural."""
    text = HEAD
    places: dict[str, list[int]] = {}
    for name in (
        "bought back at a gain",
        "bought back at a loss",
        "split with cash for half a share",
        "one of ten sold in a transfer",
        "distribution above the cost",
    ):
        kind, (given, rest) = NAMED[name]
        # A fund of its own for each entry, and two of the distribution.
        for fund in ("AAA", "BBB") if kind == "distribution" else (f"F{len(text)}",):
            legs = [[leg.replace("VTI", fund) for leg in some] for some in (given, rest)]
            text += _bought(legs[0]) + _txn("2025-06-02", *legs[0], *legs[1])
            places.setdefault(kind, []).append(text.count("\n") - len(given) - len(rest))
    ledger = write_ledger(tmp_path, text)
    proc = bea(["--file", str(ledger), "report", "capital-gains"], tmp_path)
    assert (proc.returncode, proc.stderr) == (0, "")

    def at(kind: str) -> str:
        return ", ".join(f"{ledger}:{line}" for line in places[kind])

    assert proc.stdout.splitlines()[-7:] == [
        "No priced sales.",
        "",
        f"2 lot reductions without a price book a gain or a loss that is not counted: {at('bought_back')} (where a lot "
        "was sold and bought back, add @ PRICE, the price it was sold at, to the posting that gives it up).",
        "",
        "2 lot reductions without a price book a gain or a loss on a part of them that is not counted: "
        f"{at('in_part')} (a price there would report all of them as sold: record the split or the move whole, any "
        "fraction included, then sell that part @ PRICE in an entry of its own).",
        "",
        f"2 distributions above the cost of their lots book a gain that is not counted: {at('distribution')} (add @ "
        "PRICE, the cash received per unit, to each posting that gives a lot up).",
    ]


# Each ledger as the text says to write it, with the gain its entry booked before.
FOLLOWED = {
    "bought back": (
        [TEN],
        [_txn("2025-06-02", f"{TEN} @ 150.00 USD", "Assets:Broker 10 VTI {150.00 USD}", "Income:Gains")],
        "500",
    ),
    "split, the fraction sold": (
        [FIFTEEN],
        [
            _txn("2025-06-02", FIFTEEN, "Assets:Broker 22.5 VTI {60.00 USD, 2024-01-02}"),
            _txn(
                "2025-06-02",
                "Assets:Broker -0.5 VTI {60.00 USD, 2024-01-02} @ 70.00 USD",
                "Assets:Bank 35.00 USD",
                "Income:Gains",
            ),
        ],
        "5",
    ),
    "distribution above the cost": (
        ["Assets:Broker -10 VTI {3.00 USD, 2024-01-02}"],
        [
            _txn(
                "2025-06-02",
                "Assets:Broker -10 VTI {3.00 USD, 2024-01-02} @ 5.00 USD",
                "Assets:Broker 10 VTI {0.00 USD, 2024-01-02}",
                "Assets:Bank 50.00 USD",
                "Income:Gains",
            )
        ],
        "20",
    ),
}


@pytest.mark.parametrize(("given", "entries", "gain"), FOLLOWED.values(), ids=FOLLOWED)
def test_the_way_on_reports_the_booked_gain(tmp_path: Path, given: list[str], entries: list[str], gain: str) -> None:
    answer = _answer(tmp_path, HEAD + _bought(given) + "".join(entries))
    assert [Decimal(row["gain"]["number"]) for row in answer["rows"]] == [Decimal(gain)]
    assert answer["unpriced_reductions"] == []
