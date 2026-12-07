"""Periods before year 1000 keep their four-digit year (w5/936).

The pre-1.31 grammar substituted `year-1027` as `999` and rebuilt `0999-W01`
as `999-W1`, then rejected its own replacement. Fava 1.31 reads four digits
after a variable as a year that starts a range, never as an offset
(w31-routine/221), so years before 1000 are named directly.
"""

from __future__ import annotations

import datetime
import json
from pathlib import Path

import pytest

from fava.util import date as fava_date
from fava.util.date import FiscalYearEnd, InvalidDateRangeError
from fava.util.date_parser import NoSuchPeriodError, parse_date
from tests.test_import_source_facts import _bea

TODAY = datetime.date(2026, 6, 15)


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(fava_date, "local_today", lambda: TODAY)


@pytest.mark.parametrize(
    ("absolute", "begin", "end"),
    [
        ("0999", datetime.date(999, 1, 1), datetime.date(1000, 1, 1)),
        ("0001", datetime.date(1, 1, 1), datetime.date(2, 1, 1)),
        ("FY0999", datetime.date(999, 1, 1), datetime.date(1000, 1, 1)),
        ("0999-Q2", datetime.date(999, 4, 1), datetime.date(999, 7, 1)),
        ("0999-06", datetime.date(999, 6, 1), datetime.date(999, 7, 1)),
        ("FY0999-Q2", datetime.date(999, 4, 1), datetime.date(999, 7, 1)),
        ("0999-W01", datetime.date(998, 12, 31), datetime.date(999, 1, 7)),
    ],
)
def test_a_period_before_year_1000_parses(absolute: str, begin: datetime.date, end: datetime.date) -> None:
    date_range = parse_date(absolute, FiscalYearEnd(12, 31))

    assert (date_range.begin, date_range.end) == (begin, end)


@pytest.mark.parametrize("relative", ["year-1027", "fiscal_year-1027", "quarter-1999"])
def test_four_digits_after_a_variable_are_a_year(relative: str) -> None:
    with pytest.raises(InvalidDateRangeError):
        parse_date(relative, FiscalYearEnd(12, 31))


def test_ordinary_years_and_invalid_weeks_are_unchanged() -> None:
    assert parse_date("year-1") == parse_date("2025")
    assert parse_date("week") == parse_date("2026-W25")
    date_range = parse_date("2024-W10")
    assert (date_range.begin, date_range.end) == (datetime.date(2024, 3, 4), datetime.date(2024, 3, 11))
    with pytest.raises(NoSuchPeriodError, match="Invalid week: 53"):
        parse_date("2021-W53")


def test_an_absolute_iso_week_before_year_1000_reports(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(
        'option "operating_currency" "USD"\n'
        "0001-01-01 open Assets:Cash USD\n0001-01-01 open Income:Salary USD\n"
        '0999-01-02 * "Three-digit year"\n  Assets:Cash 2.00 USD\n  Income:Salary -2.00 USD\n'
    )

    result = _bea(tmp_path, "report", "income-statement", "--time", "0999-W01", "--interval", "yearly")

    assert result.returncode == 0, result.stderr
    assert "2.00" in json.dumps(json.loads(result.stdout)["data"])
