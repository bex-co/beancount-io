"""`bea add custom -t fava-option` writes only a `fiscal-year-end` bea's fiscal periods can use (w1/442).

`fiscal-year-end` is the one Fava option bea reads. A value such as `06/30`,
`6-30`, `June 30` or `00-31`, a `date:` value, no value, or a misspelled name
such as `fiscal-year-ends` was written with exit 0 and no warning, `bea check`
stayed green, and the mistake surfaced only when `--time FY2026` or
`--interval fiscal_year` refused the line just written. Each is now refused
before anything is written, in the reports' own words for the same line.
Every other Fava option is written unread, as before.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()
LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Income:Salary USD
2026-02-01 * "Salary"
  Income:Salary  -100.00 USD
  Assets:Checking
"""

# Values after `-t fava-option`, the same option written by hand, and what the report calls it.
UNUSABLE = {
    "unparsed": (["text:fiscal-year-end", "text:13-45"], '"fiscal-year-end" "13-45"', "is invalid"),
    "slash": (["text:fiscal-year-end", "text:06/30"], '"fiscal-year-end" "06/30"', "is invalid"),
    "one-digit-month": (["text:fiscal-year-end", "text:6-30"], '"fiscal-year-end" "6-30"', "is invalid"),
    "month-name": (["text:fiscal-year-end", "text:June 30"], '"fiscal-year-end" "June 30"', "is invalid"),
    "no-such-day": (["text:fiscal-year-end", "text:04-31"], '"fiscal-year-end" "04-31"', "is invalid"),
    "month-zero": (["text:fiscal-year-end", "text:00-31"], '"fiscal-year-end" "00-31"', "is invalid"),
    "underscore-month-zero": (["text:fiscal_year_end", "text:00-31"], '"fiscal_year_end" "00-31"', "is invalid"),
    "date-value": (["text:fiscal-year-end", "date:2026-06-30"], '"fiscal-year-end" 2026-06-30', "is invalid"),
    "no-value": (["text:fiscal-year-end"], '"fiscal-year-end"', "is invalid"),
    "misspelled": (["text:fiscal-year-ends", "text:06-30"], '"fiscal-year-ends" "06-30"', "looks misspelled"),
    "capitalized": (["text:Fiscal-Year-End", "text:06-30"], '"Fiscal-Year-End" "06-30"', "looks misspelled"),
}


def _ledger(tmp_path: Path, text: str = LEDGER) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _add(ledger: Path, values: list[str], *extra: str, kind: str = "fava-option") -> Any:
    flags = [arg for value in values for arg in ("-v", value)]
    return runner.invoke(
        app, ["--json", "--file", str(ledger), "add", "custom", "--date", "2026-01-01", "-t", kind, *flags, *extra]
    )


def _report(ledger: Path, *period: str) -> tuple[int, dict[str, Any]]:
    result = runner.invoke(app, ["--json", "--file", str(ledger), "report", "income-statement", *period])
    return result.exit_code, json.loads(result.stdout if result.exit_code == 0 else result.stderr)


@pytest.mark.parametrize("case", list(UNUSABLE))
def test_a_year_end_the_fiscal_reports_refuse_is_refused_in_their_words(tmp_path: Path, case: str) -> None:
    values, written, problem = UNUSABLE[case]
    ledger = _ledger(tmp_path)
    before = ledger.read_bytes()

    refused = _add(ledger, values)

    assert refused.exit_code == 2, refused.stdout + refused.stderr
    error = json.loads(refused.stderr)["error"]
    assert error["category"] == "usage"
    assert error["message"] == (
        f"This fiscal-year-end option {problem}: bea's fiscal periods (--time FY2026, --interval fiscal_year) "
        "cannot use it. Nothing was written."
    )
    *reasons, hint = error["details"]
    assert (
        hint == 'Declare the year end as MM-DD, such as "06-30": -t fava-option -v text:fiscal-year-end -v text:06-30.'
    )
    assert ledger.read_bytes() == before
    # Not a Beancount error, so --allow-errors does not write it either.
    assert _add(ledger, values, "--allow-errors").exit_code == 2
    assert ledger.read_bytes() == before

    # The same option written by hand: the fiscal report refuses it with the same reason.
    ledger.write_text(LEDGER + f'2026-01-01 custom "fava-option" {written}\n')
    exit_code, payload = _report(ledger, "-t", "FY2026")
    assert exit_code == 1, payload
    assert payload["error"]["message"].startswith(f"The ledger's fiscal-year-end option {problem}, so ")
    *report_reasons, _ = payload["error"]["details"]
    assert len(report_reasons) == len(reasons) == 1
    assert report_reasons[0].endswith(reasons[0])


@pytest.mark.parametrize(
    ("values", "start", "end_exclusive"),
    [
        (["text:fiscal-year-end", "text:06-30"], "2025-07-01", "2026-07-01"),
        (["text:fiscal_year_end", "text:06-30"], "2025-07-01", "2026-07-01"),
        # A month from 13 to 24 is a year end in the following calendar year.
        (["text:fiscal-year-end", "text:15-31"], "2026-04-01", "2027-04-01"),
    ],
)
def test_a_year_end_the_reports_read_is_written_and_read(
    tmp_path: Path, values: list[str], start: str, end_exclusive: str
) -> None:
    ledger = _ledger(tmp_path)

    written = _add(ledger, values)

    assert written.exit_code == 0, written.stderr
    assert json.loads(written.stdout)["data"]["warnings"] == []
    exit_code, payload = _report(ledger, "-t", "FY2026")
    assert exit_code == 0, payload
    assert payload["data"]["period"] == {"start": start, "end_exclusive": end_exclusive}
    exit_code, payload = _report(ledger, "-i", "fiscal_quarter")
    assert exit_code == 0, payload


@pytest.mark.parametrize(
    ("kind", "values"),
    [
        # bea reads no other Fava option, so it does not judge one.
        ("fava-option", ["text:currency-column", "text:abc"]),
        ("fava-option", ["text:locale", "number:5"]),
        ("fava-option", ["text:no-such-option", "text:06/30"]),
        # Fava reads only the exact type `fava-option`.
        ("Fava-Option", ["text:fiscal-year-end", "text:06/30"]),
        ("fava-extension", ["text:fiscal-year-end", "text:06/30"]),
    ],
)
def test_other_options_and_types_are_written_unread(tmp_path: Path, kind: str, values: list[str]) -> None:
    ledger = _ledger(tmp_path)

    written = _add(ledger, values, kind=kind)

    assert written.exit_code == 0, written.stderr
    assert json.loads(written.stdout)["data"]["written"] == 1
    exit_code, payload = _report(ledger, "-t", "FY2026")
    assert exit_code == 0, payload
    assert payload["data"]["period"] == {"start": "2026-01-01", "end_exclusive": "2027-01-01"}
