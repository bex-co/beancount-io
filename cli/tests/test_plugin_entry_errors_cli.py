"""One bad forecast template or amortized entry no longer undoes the rest (w1/401).

A typo in one ``#`` template's UNTIL date, or an ``amortize_months`` that is
not a whole number from 1 to 1200, used to raise out of the bundled plugin.
Beancount then dropped the plugin's whole output, so every other forecast or
amortization reverted to its single source entry, and the error named the
``plugin`` line with a raw Python exception. Now the bad entry stays as
written, its error names its own line, and every other entry still expands,
as the hosted ledger service's ports of the same plugins already do.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from tests.report_helpers import bea, write_ledger

FORECASTS = """option "operating_currency" "USD"
plugin "fava.plugins.forecast"
plugin "fava.plugins.amortize_over"

2024-01-01 open Assets:Checking USD
2024-01-01 open Assets:Prepaid USD
2024-01-01 open Expenses:Rent USD
2024-01-01 open Expenses:Phone USD
2024-01-01 open Expenses:Insurance USD

2024-01-01 # "Rent [MONTHLY REPEAT 3 TIMES]"
  Expenses:Rent  1000.00 USD
  Assets:Checking

2024-01-15 # "Phone [MONTHLY UNTIL {until}]"
  Expenses:Phone  50.00 USD
  Assets:Checking

2024-01-01 * "Car insurance"
  amortize_months: 3
  Assets:Prepaid  -600.00 USD
  Expenses:Insurance
"""

AMORTIZATIONS = """option "operating_currency" "USD"
plugin "fava.plugins.amortize_over"

2024-01-01 open Assets:Prepaid USD
2024-01-01 open Expenses:Insurance USD
"""

AMORTIZED = """
2024-01-01 * "Months {label}"
  amortize_months: {value}
  Assets:Prepaid  -600.00 USD
  Expenses:Insurance
"""

# label -> the metadata value as written, and its error (None when it splits).
MONTHS: dict[str, tuple[str, str | None]] = {
    "zero": ("0", "amortize_months must be a positive integer."),
    "negative": ("-3", "amortize_months must be a positive integer."),
    "fraction": ("2.5", "amortize_months must be a positive integer."),
    "digits": ('"3"', None),
    "cap": ("1200", None),
    "over": (
        "1201",
        "amortize_months is 1201, which exceeds the maximum of 1200 months; the transaction was not amortized.",
    ),
}


def _line_of(text: str, needle: str) -> int:
    return next(number for number, line in enumerate(text.splitlines(), start=1) if needle in line)


def _check_details(ledger: Path, tmp_path: Path) -> list[str]:
    proc = bea(["--file", str(ledger), "--json", "check"], tmp_path)
    assert proc.returncode == 1, (proc.stdout, proc.stderr)
    details: list[str] = json.loads(proc.stderr)["error"]["details"]
    return details


def _transactions(ledger: Path, tmp_path: Path) -> list[dict[str, Any]]:
    proc = bea(
        [
            "--file",
            str(ledger),
            "--json",
            "list",
            "transaction",
            "--allow-errors",
            "--to-date",
            "2024-12-31",
            "--sort",
            "oldest",
        ],
        tmp_path,
    )
    assert proc.returncode == 0, proc.stderr
    rows: list[dict[str, Any]] = json.loads(proc.stdout)["data"]
    return rows


@pytest.mark.parametrize("until", ["2024-06-31", "2024-13-01"])
def test_a_bad_until_keeps_its_template_and_the_rest_expand(tmp_path: Path, until: str) -> None:
    text = FORECASTS.format(until=until)
    ledger = write_ledger(tmp_path, text)

    template_line = _line_of(text, "Phone [MONTHLY")
    assert _check_details(ledger, tmp_path) == [
        f"{ledger}:{template_line}: Forecast template was not expanded: Invalid forecast UNTIL date: {until}",
    ]

    rows = _transactions(ledger, tmp_path)
    phone = [row for row in rows if row["narration"].startswith("Phone")]
    assert [(row["date"], row["flag"], row["narration"]) for row in phone] == [
        ("2024-01-15", "#", f"Phone [MONTHLY UNTIL {until}]"),
    ]
    assert [row["date"] for row in rows if row["narration"] == "Rent"] == ["2024-01-01", "2024-02-01", "2024-03-01"]

    report = bea(
        ["--file", str(ledger), "--json", "report", "income-statement", "--time", "2024-02", "--allow-errors"], tmp_path
    )
    assert report.returncode == 0, report.stderr
    expenses = {
        child["account"]: child["balance"] for child in json.loads(report.stdout)["data"]["expenses"]["children"]
    }
    assert expenses == {
        "Expenses:Insurance": {"USD": "200.00"},
        "Expenses:Phone": {},
        "Expenses:Rent": {"USD": "1000.00"},
    }


def test_each_amortize_months_value_is_judged_on_its_own(tmp_path: Path) -> None:
    text = AMORTIZATIONS + "".join(
        AMORTIZED.format(label=label, value=value) for label, (value, _error) in MONTHS.items()
    )
    ledger = write_ledger(tmp_path, text)

    assert _check_details(ledger, tmp_path) == [
        f"{ledger}:{_line_of(text, f'Months {label}')}: {error}"
        for label, (_value, error) in MONTHS.items()
        if error is not None
    ]

    rows = _transactions(ledger, tmp_path)
    for label, (_value, error) in MONTHS.items():
        mine = [row for row in rows if row["narration"].startswith(f"Months {label}")]
        if error is not None:
            # Kept whole and unsplit, so the books still balance.
            assert [(row["narration"], row["postings"][0]["units"]["number"]) for row in mine] == [
                (f"Months {label}", "-600.00")
            ]
    digits = [row for row in rows if row["narration"].startswith("Months digits")]
    assert [(row["date"], row["narration"], row["postings"][0]["units"]["number"]) for row in digits] == [
        ("2024-01-01", "Months digits (1/3)", "-200.00"),
        ("2024-02-01", "Months digits (2/3)", "-200.00"),
        ("2024-03-01", "Months digits (3/3)", "-200.00"),
    ]
    century = [row for row in rows if row["narration"].startswith("Months cap")]
    assert [row["narration"] for row in century] == [f"Months cap ({month}/1200)" for month in range(1, 13)]
    assert {row["postings"][0]["units"]["number"] for row in century} == {"-0.50"}
