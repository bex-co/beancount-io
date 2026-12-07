"""Parsing of the date expressions that Fava's time filter supports.

From Fava 1.31 (`fava/util/date_parser.py`), which replaced the regex grammar
that read `month-2027-03` as the single day 1858-01-03 (w31-routine/221). See
:func:`parse_date` for the supported syntax and the Beancount.io changes.
"""

from __future__ import annotations

import datetime as dt
import re
from datetime import timedelta
from typing import TYPE_CHECKING, Literal

from fava.util import date as _date
from fava.util.date import (
    END_OF_YEAR,
    DateRange,
    Day,
    FiscalQuarter,
    FiscalYear,
    InvalidDateRangeError,
    Month,
    Quarter,
    Week,
    Year,
    month_offset,
)
from fava.util.parsing import (
    KeywordTokenKind,
    Lexer,
    LiteralTokenKind,
    ParseError,
    ParserBase,
    TokenKind,
    UnexpectedTokenError,
)


if TYPE_CHECKING:  # pragma: no cover
    from fava.util.date import FiscalYearEnd, Interval
    from fava.util.parsing import Token


class NoSuchPeriodError(ParseError):
    """A date expression is valid syntax but denotes no existing period.

    This covers dates that do not exist, like the 30th of February or week
    99, years outside the range that dates support, and fiscal quarters for
    a fiscal year end that does not have any.

    Beancount.io change: the message is the cause's own ("day is out of range
    for month", "Invalid week: 99"), which `bea` shows after its refusal.
    """


#: The variables that denote a period around the current day.
Variable = Literal[
    "fiscal_year",
    "fiscal_quarter",
    "year",
    "quarter",
    "month",
    "week",
    "day",
]

FY = TokenKind(r"fy\d{4}", lambda s: int(s[2:]))
YEAR = TokenKind(r"\d{4}", int)
VARIABLE: KeywordTokenKind[Variable] = KeywordTokenKind(Variable)
QUARTER = TokenKind(r"q[1-4]", lambda s: int(s[1:]))
WEEK = TokenKind(r"w\d{2}", lambda s: int(s[1:]))
NUMBER = TokenKind(r"\d{1,3}", int)
PLUS = LiteralTokenKind("+")
DASH = LiteralTokenKind("-")
OPEN = LiteralTokenKind("(")
CLOSE = LiteralTokenKind(")")
#: Beancount.io change: `2016 to 2017` is a range, as it was in the grammar
#: before Fava 1.31 and as the hosted service reads it.
TO = LiteralTokenKind("to")

#: The lexer for date expressions.
_LEXER = Lexer(
    (FY, YEAR, VARIABLE, QUARTER, WEEK, NUMBER, PLUS, DASH, OPEN, CLOSE, TO),
    flags=re.IGNORECASE,
)


class Period:
    """A period given by its first day and the interval that it spans."""

    def __init__(self, begin: dt.date, interval: Interval) -> None:
        self._begin = begin
        self.interval = interval

    @property
    def begin(self) -> dt.date:
        """The first day of this period."""
        return self._begin

    @property
    def date_range(self) -> DateRange:
        """The range of dates that this period spans."""
        begin = self.begin
        return DateRange(begin, self.interval.get_next(begin))

    def refine(self, token: Token) -> Period:
        """Narrow this period down, e.g. a year to one of its months."""
        raise UnexpectedTokenError(token.text)


class YearPeriod(Period):
    """A calendar year, which can be refined to a month, quarter or week."""

    def __init__(self, year: int) -> None:
        super().__init__(dt.date(year, 1, 1), Year)

    def refine(self, token: Token) -> Period:
        year = self.begin.year
        if token.kind is NUMBER:
            return MonthPeriod(year, NUMBER.value(token))
        if token.kind is QUARTER:
            month = (QUARTER.value(token) - 1) * 3 + 1
            return Period(dt.date(year, month, 1), Quarter)
        if token.kind is WEEK:
            begin = dt.date.fromisocalendar(year, WEEK.value(token), 1)
            return Period(begin, Week)
        raise UnexpectedTokenError(token.text)


class MonthPeriod(Period):
    """A month, which can be refined to one of its days."""

    def __init__(self, year: int, month: int) -> None:
        super().__init__(dt.date(year, month, 1), Month)

    def refine(self, token: Token) -> Period:
        if token.kind is NUMBER:
            begin = dt.date(self.begin.year, self.begin.month, NUMBER.value(token))
            return Period(begin, Day)
        raise UnexpectedTokenError(token.text)


class FiscalYearPeriod(Period):
    """A fiscal year, which can be refined to one of its quarters.

    Beancount.io change: it starts in calendar year `begin_year`, and its
    first day is built only when the whole year is read. A quarter of a fiscal
    year that starts in year 0 therefore still answers: FY0001-Q3 under 06-30
    is 0001-01-01 to 0001-04-01 (w5/932).
    """

    def __init__(self, begin_year: int, fye: FiscalYearEnd) -> None:
        self._begin_year = begin_year
        self._fye = fye
        self.interval = FiscalYear(fye)

    @property
    def begin(self) -> dt.date:
        return dt.date(self._begin_year, self._fye.start_month_of_year, self._fye.start_day)

    def refine(self, token: Token) -> Period:
        if token.kind is QUARTER:
            fiscal_quarter = FiscalQuarter(self._fye)
            year_delta, month0 = divmod(self._fye.start_month_of_year - 1 + (QUARTER.value(token) - 1) * 3, 12)
            begin = dt.date(self._begin_year + year_delta, month0 + 1, self._fye.start_day)
            return Period(begin, fiscal_quarter)
        raise UnexpectedTokenError(token.text)


def _period_for_variable(name: Variable, offset: int, fye: FiscalYearEnd) -> Period:
    """The period that a variable like 'month+2' refers to."""
    today = _date.local_today()
    if name == "fiscal_year":
        cur = FiscalYear(fye).get_prev(today)
        return FiscalYearPeriod(cur.replace(year=cur.year + offset).year, fye)
    if name == "fiscal_quarter":
        fiscal_quarter = FiscalQuarter(fye)
        begin = month_offset(fiscal_quarter.get_prev(today), offset * 3)
        return Period(begin, fiscal_quarter)
    if name == "year":
        return YearPeriod(today.year + offset)
    if name == "quarter":
        begin = month_offset(Quarter.get_prev(today), offset * 3)
        return Period(begin, Quarter)
    if name == "month":
        begin = month_offset(Month.get_prev(today), offset)
        return MonthPeriod(begin.year, begin.month)
    if name == "week":
        return Period(Week.get_prev(today) + timedelta(offset * 7), Week)
    return Period(today + timedelta(offset), Day)


class _DateExpressionParser(ParserBase):
    """A parser for Fava's date expressions.

    The grammar is roughly the following, with the caveat that a '-' (or
    'to') is only a range separator if it is followed by the start of another
    period::

        expression := period [('-' | 'to') period]
        period     := atom {'-' refinement}
        atom       := YEAR | FY | variable | '(' variable ')'
        variable   := VARIABLE [('+' | '-') NUMBER]
        refinement := NUMBER | QUARTER | WEEK
    """

    def __init__(self, string: str, fye: FiscalYearEnd) -> None:
        super().__init__(tuple(_LEXER.tokenize(string)))
        self._fye = fye

    def parse(self) -> DateRange:
        """Parse the whole expression into a date range."""
        date_range = self._period().date_range
        if self._at_separator():
            self.advance()
            end = self._period().date_range.end
            date_range = DateRange(date_range.begin, end)
        if remaining := self.peek():
            raise UnexpectedTokenError(remaining.text)
        return date_range

    def _at_separator(self) -> bool:
        """Whether the current token separates the two ends of a range."""
        return self.peek_kind() in (DASH, TO) and self.peek_kind(1) in (
            FY,
            OPEN,
            VARIABLE,
            YEAR,
        )

    def _period(self) -> Period:
        """Parse a single period, like '2010-03' or '(month)-10'."""
        token = self.advance()
        if token.kind is YEAR:
            period: Period = YearPeriod(YEAR.value(token))
        elif token.kind is FY:
            period = FiscalYearPeriod(self._fye.begin_year_for_year(FY.value(token)), self._fye)
        elif token.kind is VARIABLE:
            period = self._variable(VARIABLE.value(token))
        elif token.kind is OPEN:
            period = self._variable(self.expect(VARIABLE))
            self.expect(CLOSE)
        else:
            raise UnexpectedTokenError(token.text)

        while self.peek_kind() is DASH and not self._at_separator():
            self.advance()
            period = period.refine(self.advance())
        return period

    def _variable(self, name: Variable) -> Period:
        """Parse the optional offset of a variable and evaluate it."""
        offset = 0
        if (sign := self.peek_kind()) in (DASH, PLUS) and self.peek_kind(1) is NUMBER:
            self.advance()
            number = self.expect(NUMBER)
            offset = number if sign is PLUS else -number
        return _period_for_variable(name, offset, self._fye)


def parse_date(string: str, fye: FiscalYearEnd | None = None) -> DateRange:
    """Parse a date.

    Example of supported formats:

    - 2010-03-15, 2010-03, 2010, 2010-3-15
    - 2010-W01, 2010-Q3
    - FY2012, FY2012-Q2

    Instead of a year, month, etc., one of the variables 'year', 'quarter',
    'month', 'week', 'day', 'fiscal_year' and 'fiscal_quarter' can be used to
    refer to the period around the current day. They support addition and
    subtraction of an offset of up to three digits, e.g. 'month-2' - four
    digits are a year and hence start a range. To subtract from the *date*
    instead of shifting the period, put the variable in parentheses -
    'month-10' is ten months ago whereas '(month)-10' is the tenth of the
    current month.

    A range of dates can be expressed as 'start - end' or 'start to end',
    where start and end look like one of the above examples.

    Args:
        string: A date(range) in our custom format.
        fye: The fiscal year end to consider.

    Returns:
        The range of dates.

    Raises:
        ParseError: If parsing the string failed. `UnexpectedTokenError` is
            bad syntax; `NoSuchPeriodError` a period that does not exist.
        InvalidDateRangeError: For an invalid date range, e.g. '2012 - 2010'
    """
    try:
        return _DateExpressionParser(string, fye or END_OF_YEAR).parse()
    except ValueError as error:
        if isinstance(error, (ParseError, InvalidDateRangeError)):
            raise
        # Errors from a date creation or similar (e.g. invalid month)
        raise NoSuchPeriodError(str(error)) from error
