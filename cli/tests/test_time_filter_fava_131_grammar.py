"""`--time` reads Fava 1.31's date expressions, as the hosted service does (w31-routine/221).

The vendored parser was the regex grammar Fava replaced in 1.31. It took any
number of digits as an offset, so `month-2027-03` (this month through March
2027) read as the single day 1858-01-03, and it refused `2026-3`,
`month - 1` and `(year)-3`, which Fava 1.31 reads.
"""

from __future__ import annotations

import datetime
import json
import re
from pathlib import Path

import pytest

from fava.util import date as fava_date
from fava.util.date import InvalidDateRangeError, parse_fye_string
from fava.util.date_parser import NoSuchPeriodError, parse_date
from fava.util.parsing import UnexpectedTokenError
from tests.test_import_source_facts import _bea

TODAY = datetime.date(2026, 12, 1)
CORPUS = Path(__file__).parent / "fixtures" / "fava_date_expressions.json"


def _today(monkeypatch: pytest.MonkeyPatch, day: datetime.date = TODAY) -> None:
    monkeypatch.setattr(fava_date, "local_today", lambda: day)


def _range(value: str, fye: str = "12-31") -> tuple[str, str]:
    date_range = parse_date(value, parse_fye_string(fye))
    return date_range.begin.isoformat(), date_range.end.isoformat()


@pytest.mark.parametrize(
    ("value", "begin", "end"),
    [
        # Once read as a period thousands of months or days back.
        ("month-2027-03", "2026-12-01", "2027-04-01"),
        ("month-2027", "2026-12-01", "2028-01-01"),
        ("day-2027", "2026-12-01", "2028-01-01"),
        # Once refused.
        ("year-2027", "2026-01-01", "2028-01-01"),
        ("quarter-2027-q2", "2026-10-01", "2027-07-01"),
        ("week-2027-w05", "2026-11-30", "2027-02-08"),
        ("2026-3", "2026-03-01", "2026-04-01"),
        ("2026-3-5", "2026-03-05", "2026-03-06"),
        ("month - 1", "2026-11-01", "2026-12-01"),
        ("year +1", "2027-01-01", "2028-01-01"),
        ("( month )", "2026-12-01", "2027-01-01"),
        ("(year)-3", "2026-03-01", "2026-04-01"),
        ("(year+3)-3-3", "2029-03-03", "2029-03-04"),
        ("(month)-013", "2026-12-13", "2026-12-14"),
        ("9999", "9999-01-01", "9999-12-31"),
        # Unchanged.
        ("2026-12 - 2027-03", "2026-12-01", "2027-04-01"),
        ("month-1", "2026-11-01", "2026-12-01"),
        ("(month)-10", "2026-12-10", "2026-12-11"),
        ("FY2026", "2026-01-01", "2027-01-01"),
        # Kept although Fava 1.31 dropped it.
        ("2026 to 2027", "2026-01-01", "2028-01-01"),
    ],
)
def test_expressions_read_as_fava_131_reads_them(
    monkeypatch: pytest.MonkeyPatch, value: str, begin: str, end: str
) -> None:
    _today(monkeypatch)

    assert _range(value) == (begin, end)


@pytest.mark.parametrize(
    ("value", "error"),
    [
        ("2026-02-30", NoSuchPeriodError),
        ("2026-W99", NoSuchPeriodError),
        ("FY2026-Q5", UnexpectedTokenError),
        ("2027 - 2026", InvalidDateRangeError),
        ("year-1027", InvalidDateRangeError),
        ("week+1000", UnexpectedTokenError),
        ("2026 - 2027 - 2028", UnexpectedTokenError),
    ],
)
def test_what_fava_refuses_is_refused(monkeypatch: pytest.MonkeyPatch, value: str, error: type[Exception]) -> None:
    _today(monkeypatch)

    with pytest.raises(error):
        parse_date(value)


def test_the_corpus_reads_as_fava_131_reads_it(monkeypatch: pytest.MonkeyPatch) -> None:
    corpus = json.loads(CORPUS.read_text(encoding="utf-8"))["cases"]
    assert len(corpus) >= 1000
    differences = []
    for value, fye, today, begin, end in corpus:
        _today(monkeypatch, datetime.date.fromisoformat(today))
        try:
            answer: tuple[str, str] | None = _range(value, fye)
        except (ValueError, OverflowError):
            answer = None
        if begin is None and answer is not None and re.search(r"fy0001\s*-\s*q", value, re.IGNORECASE):
            # The quarter of a fiscal year that starts in year 0 (w5/932).
            if answer[0].startswith("0001-"):
                continue
        if answer != (None if begin is None else (begin, end)):
            differences.append((value, fye, today, begin, end, answer))
    assert differences == []


def test_the_report_reads_this_month_through_march(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(
        'option "operating_currency" "USD"\n'
        "2026-01-01 open Assets:Cash USD\n2026-01-01 open Income:Salary USD\n"
        '2027-03-31 * "Pay"\n  Assets:Cash 10.00 USD\n  Income:Salary -10.00 USD\n'
    )

    result = _bea(tmp_path, "report", "income-statement", "--time", "2026-12 - 2027-3", "--interval", "monthly")

    assert result.returncode == 0, result.stderr
    period = json.loads(result.stdout)["data"]["period"]
    assert period == {"start": "2026-12-01", "end_exclusive": "2027-04-01"}
