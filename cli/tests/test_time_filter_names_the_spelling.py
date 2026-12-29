"""A period typed as people say it is refused with the spelling `--time` takes (w1/787).

`-t "last month"`, `"last 30 days"`, `"2025 Q3"` and `ytd` were refused with a
list of forms that left out `month-1`, `'day-29 - day'`, `2025-Q3` and
`'year - day'`, and neither `--help` nor USAGE.md named them. The refusal now
names the one for what was typed, and it works as pasted. The grammar itself
stays Fava 1.31's, as the hosted service reads it (w31-routine/221).
"""

from __future__ import annotations

import datetime
import json
import re
import shlex
from collections.abc import Callable
from pathlib import Path

import pytest

from bea_engine import protocol
from bea_engine.report import answer
from fava.util import date as fava_date
from fava.util.date import END_OF_YEAR
from fava.util.date_parser import parse_date
from tests.test_import_source_facts import _bea

USAGE = Path(__file__).resolve().parents[1] / "docs" / "USAGE.md"
FORMS = (
    "Use a period such as 2026, 2026-Q3, 2026-08, 2026-W31 or 2026-08-15, one relative to today such as month or "
    "month-1 (last month), or a range such as '2026-01 - 2026-06' or 'day-29 - day' (the last 30 days)."
)
LEDGER = """option "operating_currency" "USD"
2020-01-01 open Assets:Cash USD
2020-01-01 open Expenses:Food USD
2025-08-05 * "Lunch"
  Expenses:Food  10 USD
  Assets:Cash
"""

DAY = datetime.timedelta(days=1)
#: The first and last day of a year, 31 March, a leap day, a Monday and a Sunday.
DAYS = [
    datetime.date.fromisoformat(day)
    for day in ("2026-01-01", "2026-12-31", "2026-03-31", "2024-02-29", "2026-12-28", "2026-12-27", "2026-12-29")
]
type Span = tuple[datetime.date, datetime.date]


def _month_before(day: datetime.date, months: int = 1) -> datetime.date:
    """The first of the month `months` months before `day`'s."""
    for _ in range(months):
        day = day.replace(day=1) - DAY
    return day.replace(day=1)


def _next_month(first: datetime.date) -> datetime.date:
    return (first + 31 * DAY).replace(day=1)


def _quarter(day: datetime.date) -> datetime.date:
    return day.replace(month=day.month - (day.month - 1) % 3, day=1)


def _monday(day: datetime.date) -> datetime.date:
    return day - day.weekday() * DAY


#: What people type, the spelling, and the days it has to cover (the end excluded), worked out without the parser.
RELATIVE: list[tuple[str, str, Callable[[datetime.date], Span]]] = [
    ("last month", "month-1", lambda day: (_month_before(day), day.replace(day=1))),
    ("last week", "week-1", lambda day: (_monday(day) - 7 * DAY, _monday(day))),
    ("last quarter", "quarter-1", lambda day: (_month_before(_quarter(day), 3), _quarter(day))),
    ("previous quarter", "quarter-1", lambda day: (_month_before(_quarter(day), 3), _quarter(day))),
    ("last year", "year-1", lambda day: (datetime.date(day.year - 1, 1, 1), datetime.date(day.year, 1, 1))),
    ("this month", "month", lambda day: (day.replace(day=1), _next_month(day.replace(day=1)))),
    ("current year", "year", lambda day: (datetime.date(day.year, 1, 1), datetime.date(day.year + 1, 1, 1))),
    ("last 30 days", "'day-29 - day'", lambda day: (day - 29 * DAY, day + DAY)),
    ("past 7 days", "'day-6 - day'", lambda day: (day - 6 * DAY, day + DAY)),
    ("last 999 days", "'day-998 - day'", lambda day: (day - 998 * DAY, day + DAY)),
    ("today", "day", lambda day: (day, day + DAY)),
    ("yesterday", "day-1", lambda day: (day - DAY, day)),
    ("ytd", "'year - day'", lambda day: (datetime.date(day.year, 1, 1), day + DAY)),
    ("year to date", "'year - day'", lambda day: (datetime.date(day.year, 1, 1), day + DAY)),
    ("month-to-date", "'month - day'", lambda day: (day.replace(day=1), day + DAY)),
    (
        "last fiscal year",
        "fiscal_year-1",
        lambda day: (datetime.date(day.year - 1, 1, 1), datetime.date(day.year, 1, 1)),
    ),
    # Upper case, other spaces, and the separators of an identifier.
    ("  LAST   Month ", "month-1", lambda day: (_month_before(day), day.replace(day=1))),
    ("last_month", "month-1", lambda day: (_month_before(day), day.replace(day=1))),
    ("Last_30_Days", "'day-29 - day'", lambda day: (day - 29 * DAY, day + DAY)),
]
#: The same for what does not depend on the day.
ABSOLUTE = [
    ("2025 Q3", "2025-Q3", "2025-07-01", "2025-10-01"),
    ("Q3 2025", "2025-Q3", "2025-07-01", "2025-10-01"),
    ("2025Q3", "2025-Q3", "2025-07-01", "2025-10-01"),
    ("q4-2025", "2025-Q4", "2025-10-01", "2026-01-01"),
    ("FY2025 Q1", "FY2025-Q1", "2025-01-01", "2025-04-01"),
    ("2025/01", "2025-01", "2025-01-01", "2025-02-01"),
    ("2025/01/15", "2025-01-15", "2025-01-15", "2025-01-16"),
    ("2025-01..2025-03", "'2025-01 - 2025-03'", "2025-01-01", "2025-04-01"),
    ("2025-01 – 2025-03", "'2025-01 - 2025-03'", "2025-01-01", "2025-04-01"),
    ("2025/01/01 - 2025/03/31", "'2025-01-01 - 2025-03-31'", "2025-01-01", "2025-04-01"),
    ("2025-W01..2025-W02", "'2025-W01 - 2025-W02'", "2024-12-30", "2025-01-13"),
    # A report's own heading, pasted.
    ("2025-01-01 through 2025-01-31", "'2025-01-01 - 2025-01-31'", "2025-01-01", "2025-02-01"),
    ("Sept 2025", "2025-09", "2025-09-01", "2025-10-01"),
    *(
        (
            f"{typed} 2025",
            f"2025-{month:02}",
            f"2025-{month:02}-01",
            _next_month(datetime.date(2025, month, 1)).isoformat(),
        )
        for month in range(1, 13)
        for typed in (f"{datetime.date(2025, month, 1):%b}", f"{datetime.date(2025, month, 1):%B}")
    ),
]


@pytest.fixture
def book(tmp_path: Path) -> Path:
    book = tmp_path / "main.bean"
    book.write_text(LEDGER, encoding="utf-8")
    return book


def _today(monkeypatch: pytest.MonkeyPatch, day: datetime.date) -> None:
    monkeypatch.setattr(fava_date, "local_today", lambda: day)


def _refusal(book: Path, time: str, kind: str = "balances") -> str:
    with pytest.raises(protocol.UsageError) as refused:
        answer(book, kind, time=time)
    return str(refused.value)


def _pasted(message: str, typed: str) -> str:
    """The value the refusal prints for `--time`, as a shell reads it."""
    lead = f"Invalid time filter {typed!r}. For that period, pass "
    assert message.startswith(lead)
    option, value = shlex.split(message.removeprefix(lead))
    assert option == "--time"
    return value


@pytest.mark.parametrize("day", DAYS, ids=str)
def test_the_spelling_named_covers_the_days_that_were_meant(
    monkeypatch: pytest.MonkeyPatch, book: Path, day: datetime.date
) -> None:
    _today(monkeypatch, day)
    for typed, printed, meant in RELATIVE:
        message = _refusal(book, typed)

        assert message.endswith(f" pass --time {printed}"), typed
        period = answer(book, "balances", time=_pasted(message, typed))["period"]
        assert (period["start"], period["end_exclusive"]) == meant(day), typed


def test_a_period_that_does_not_depend_on_the_day(book: Path) -> None:
    for typed, printed, start, end in ABSOLUTE:
        message = _refusal(book, typed)

        assert message.endswith(f" pass --time {printed}"), typed
        period = answer(book, "balances", time=_pasted(message, typed))["period"]
        assert (str(period["start"]), str(period["end_exclusive"])) == (start, end), typed


@pytest.mark.parametrize(
    "typed",
    [
        "foo",
        "last",
        "2026-01 - ",
        # More than one reading, or none that `--time` has.
        "Q3",
        "Jan",
        "01/2025",
        "1/2/2025",
        "15.01.2025",
        "2025/2026",
        "last 3 months",
        "past month",
        "last 0 days",
        "Marketing 2025",
        # An offset has three digits; `day-1000` starts a range in the year 1000.
        "last 1000 days",
        # Read, but no such period.
        "2025/13",
        "2026-06..2026-01",
    ],
)
def test_what_has_no_one_reading_gets_the_forms(book: Path, typed: str) -> None:
    assert _refusal(book, typed) == f"Invalid time filter {typed!r}. {FORMS}"


@pytest.mark.parametrize(
    ("typed", "cause"),
    [
        ("2026-13", "month must be in 1..12"),
        ("2026-02-30", "day is out of range for month"),
        ("2026-W99", "Invalid week: 99"),
        ("2026-06 - 2026-01", "End date needs to be after begin date"),
    ],
)
def test_a_cause_that_says_something_stays(book: Path, typed: str, cause: str) -> None:
    message = _refusal(book, typed)

    # Newer Pythons say which month or day it was.
    assert re.fullmatch(rf"Invalid time filter {typed!r}: {re.escape(cause)}[^.]*\. {re.escape(FORMS)}", message)


def test_every_form_the_list_names_is_read(book: Path) -> None:
    named = re.findall(r"'([^']+)'|\b(\d{4}(?:-[QW]?\d\d?)*|month(?:-1)?)(?=[ ,])", FORMS)

    forms = [quoted or bare for quoted, bare in named]
    assert forms == [
        *("2026", "2026-Q3", "2026-08", "2026-W31", "2026-08-15", "month", "month-1"),
        *("2026-01 - 2026-06", "day-29 - day"),
    ]
    for form in forms:
        assert answer(book, "balances", time=form)["period"]["start"] is not None


@pytest.mark.parametrize("fiscal_year_end", ["03-31", "01-31", "04-05"])
def test_a_quarter_is_a_calendar_quarter_whatever_the_fiscal_year(
    monkeypatch: pytest.MonkeyPatch, book: Path, fiscal_year_end: str
) -> None:
    """As `quarter` and `year` are; the fiscal periods have their own words."""
    _today(monkeypatch, datetime.date(2026, 5, 20))
    book.write_text(
        f'{LEDGER}2020-01-01 custom "fava-option" "fiscal-year-end" "{fiscal_year_end}"\n', encoding="utf-8"
    )

    for typed, start, end in (("last quarter", "2026-01-01", "2026-04-01"), ("last year", "2025-01-01", "2026-01-01")):
        period = answer(book, "balances", time=_pasted(_refusal(book, typed), typed))["period"]
        assert (str(period["start"]), str(period["end_exclusive"])) == (start, end)
    fiscal = _pasted(_refusal(book, "last fiscal year"), "last fiscal year")
    assert answer(book, "balances", time=fiscal)["period"] == answer(book, "balances", time="FY2026")["period"]
    if fiscal_year_end == "04-05":
        # It has no quarters, so none is suggested.
        assert _refusal(book, "FY2026 Q1").endswith(FORMS)


@pytest.mark.parametrize(
    "kind",
    [
        "overview",
        "income-statement",
        "balance-sheet",
        "trial-balance",
        "holdings",
        "capital-gains",
        "cash-flow",
        "budget",
    ],
)
def test_every_report_names_it(book: Path, kind: str) -> None:
    assert _refusal(book, "last month", kind).endswith(" pass --time month-1")


def test_the_command_refuses_once_and_answers_what_it_printed(tmp_path: Path, book: Path) -> None:
    refused = _bea(tmp_path, "report", "income-statement", "-t", "Q3 2025")

    assert refused.returncode == 2
    error = json.loads(refused.stderr or refused.stdout)["error"]
    assert error == {
        "category": "usage",
        "exit_code": 2,
        "message": "Invalid time filter 'Q3 2025'. For that period, pass --time 2025-Q3",
    }
    done = _bea(tmp_path, "report", "income-statement", *shlex.split(error["message"].partition("pass ")[2]))
    assert done.returncode == 0, done.stderr
    data = json.loads(done.stdout)["data"]
    assert data["period"] == {"start": "2025-07-01", "end_exclusive": "2025-10-01"}


@pytest.mark.parametrize(
    ("terms", "period"),
    [
        # Named `month`, this one, and 2025, the whole year.
        (["last", "month"], "month-1"),
        (["2025", "Q3"], "2025-Q3"),
        (["2025", "Nope"], "2025"),
    ],
)
def test_balance_terms_that_are_one_period_together(book: Path, terms: list[str], period: str) -> None:
    assert answer(book, "balances", accounts=terms)["account_filter_periods"] == [period]


def test_the_usage_table_covers_what_it_says(monkeypatch: pytest.MonkeyPatch) -> None:
    _today(monkeypatch, datetime.date(2026, 12, 29))
    table = USAGE.read_text(encoding="utf-8").partition("| Period | `--time` | Covers |\n")[2].partition("\n\n")[0]

    rows = re.findall(r"^\| (.+) \| `(.+)` \| (\S+) through (\S+) \|$", table, re.MULTILINE)

    assert len(rows) == len(table.splitlines()) - 1 >= 10
    for period, printed, first, last in rows:
        (value,) = shlex.split(printed)
        covered = parse_date(value, END_OF_YEAR)
        assert (str(covered.begin), str(covered.end - DAY)) == (first, last), period
