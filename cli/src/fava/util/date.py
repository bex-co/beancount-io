"""Date-related functionality.

Note:
    Date ranges are always tuples (start, end) from the (inclusive) start date
    to the (exclusive) end date.
"""

from __future__ import annotations

import datetime
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import timedelta
from itertools import tee
from typing import TYPE_CHECKING

from fava.util import listify


if TYPE_CHECKING:  # pragma: no cover
    from collections.abc import Iterable, Iterator


@dataclass(frozen=True)
class FiscalYearEnd:
    """Month and day that specify the end of the fiscal year."""

    month: int
    day: int

    @property
    def month_of_year(self) -> int:
        """Actual month of the year."""
        return (self.month - 1) % 12 + 1

    @property
    def year_offset(self) -> int:
        """Number of years that this is offset into the future."""
        return (self.month - 1) // 12

    @property
    def _start(self) -> datetime.date:
        """The day after the end, in 2001: no fiscal year starts on February 29."""
        return datetime.date(2001, self.month_of_year, self.day) + ONE_DAY

    @property
    def start_month_of_year(self) -> int:
        """Month of the year that the fiscal year starts in."""
        return self._start.month

    @property
    def start_day(self) -> int:
        """Day of the month that the fiscal year starts on."""
        return self._start.day

    def has_quarters(self) -> bool:
        """Whether this fiscal year end supports fiscal quarters."""
        return self.start_day == 1

    def fiscal_year(self, date: datetime.date) -> int:
        """The fiscal year that a date is in."""
        after_start = (date.month, date.day) >= (self.start_month_of_year, self.start_day)
        wraps = self.start_month_of_year < self.month_of_year
        return date.year + (after_start and not wraps) - self.year_offset

    def begin_year_for_year(self, year: int) -> int:
        """The calendar year in which fiscal year `year` begins."""
        wraps = self.start_month_of_year < self.month_of_year
        return year - 1 + wraps + self.year_offset


class FyeHasNoQuartersError(ValueError):
    """Only fiscal year that start on the first of a month have quarters."""

    def __init__(self) -> None:
        super().__init__("Cannot use fiscal quarter if fiscal year does not start on first of the month")


END_OF_YEAR = FiscalYearEnd(12, 31)


class Interval(ABC):
    """An interval."""

    @property
    @abstractmethod
    def label(self) -> str:
        """The label for the interval."""

    @abstractmethod
    def format_date(self, date: datetime.date) -> str:
        """Format a date for this interval for the Fava time filter."""

    @abstractmethod
    def get_prev(self, date: datetime.date) -> datetime.date:
        """Get the start date of the interval in which the date falls."""

    @abstractmethod
    def get_next(self, date: datetime.date) -> datetime.date:
        """Get the start date of the next interval following the date."""

    def number_of_days(self, date: datetime.date) -> int:
        """Get number of days in the surrounding interval."""
        start = self.get_prev(date)
        end = self.get_next(start)
        return (end - start).days


class _IntervalYear(Interval):
    """A year interval."""

    @property
    def label(self) -> str:
        return "Yearly"

    def format_date(self, date: datetime.date) -> str:
        return date.strftime("%Y")

    def get_prev(self, date: datetime.date) -> datetime.date:
        return datetime.date(date.year, 1, 1)

    def get_next(self, date: datetime.date) -> datetime.date:
        try:
            return datetime.date(date.year + 1, 1, 1)
        except ValueError:
            return datetime.date.max


class _IntervalQuarter(Interval):
    """A quarter interval."""

    @property
    def label(self) -> str:
        return "Quarterly"

    def format_date(self, date: datetime.date) -> str:
        return f"{date.year}-Q{(date.month - 1) // 3 + 1}"

    def get_prev(self, date: datetime.date) -> datetime.date:
        # `>=`, not `>`: the contract is "the start of the interval this date
        # falls in", so a date that already *is* a quarter start must return
        # itself. With `>`, April 1 answered January 1 — the previous
        # quarter's start — which made `_flow_ranges` read a whole Q4 as a
        # clipped fragment and drop it from an empty final quarter. Every
        # other interval's `get_prev` is idempotent on its own period starts.
        for i in [10, 7, 4]:
            if date.month >= i:
                return datetime.date(date.year, i, 1)
        return datetime.date(date.year, 1, 1)

    def get_next(self, date: datetime.date) -> datetime.date:
        for i in [4, 7, 10]:
            if date.month < i:
                return datetime.date(date.year, i, 1)
        try:
            return datetime.date(date.year + 1, 1, 1)
        except ValueError:
            return datetime.date.max


class _IntervalMonth(Interval):
    """A month interval."""

    @property
    def label(self) -> str:
        return "Monthly"

    def format_date(self, date: datetime.date) -> str:
        return date.strftime("%Y-%m")

    def get_prev(self, date: datetime.date) -> datetime.date:
        return datetime.date(date.year, date.month, 1)

    def get_next(self, date: datetime.date) -> datetime.date:
        try:
            month = (date.month % 12) + 1
            year = date.year + (date.month + 1 > 12)
            return datetime.date(year, month, 1)
        except ValueError:
            return datetime.date.max


class _IntervalWeek(Interval):
    """A week interval."""

    @property
    def label(self) -> str:
        return "Weekly"

    def format_date(self, date: datetime.date) -> str:
        return date.strftime("%G-W%V")

    def get_prev(self, date: datetime.date) -> datetime.date:
        return date - timedelta(date.weekday())

    def get_next(self, date: datetime.date) -> datetime.date:
        try:
            return date + timedelta(7 - date.weekday())
        except OverflowError:
            return datetime.date.max

    def number_of_days(self, date: datetime.date) -> int:
        """Get number of days in the surrounding interval."""
        return 7


class _IntervalDay(Interval):
    """A day interval."""

    @property
    def label(self) -> str:
        return "Daily"

    def format_date(self, date: datetime.date) -> str:
        return date.strftime("%Y-%m-%d")

    def get_prev(self, date: datetime.date) -> datetime.date:
        return date

    def get_next(self, date: datetime.date) -> datetime.date:
        try:
            return date + timedelta(1)
        except OverflowError:
            return datetime.date.max

    def number_of_days(self, date: datetime.date) -> int:
        return 1


@dataclass(frozen=True)
class FiscalYear(Interval):
    """A fiscal year interval, for a specific fiscal year end."""

    fye: FiscalYearEnd

    @property
    def label(self) -> str:
        return "Per Fiscal Year"

    def format_date(self, date: datetime.date) -> str:
        return f"FY{self.fye.fiscal_year(date):04d}"

    def get_prev(self, date: datetime.date) -> datetime.date:
        start = date.replace(month=self.fye.start_month_of_year, day=self.fye.start_day)
        return start.replace(year=date.year - 1) if date < start else start

    def get_next(self, date: datetime.date) -> datetime.date:
        start = date.replace(month=self.fye.start_month_of_year, day=self.fye.start_day)
        try:
            return start if date < start else start.replace(year=date.year + 1)
        except ValueError:
            return datetime.date.max


@dataclass(frozen=True)
class FiscalQuarter(Interval):
    """A fiscal quarter interval, for a specific fiscal year end."""

    fye: FiscalYearEnd

    def __post_init__(self) -> None:
        if not self.fye.has_quarters():
            raise FyeHasNoQuartersError

    @property
    def label(self) -> str:
        return "Per Fiscal Quarter"

    def format_date(self, date: datetime.date) -> str:
        quarter = ((date.month - self.fye.start_month_of_year) % 12) // 3
        return f"FY{self.fye.fiscal_year(date):04d}-Q{quarter + 1}"

    def get_prev(self, date: datetime.date) -> datetime.date:
        month_in_quarter = (date.month - self.fye.start_month_of_year) % 3
        return month_offset(date.replace(day=1), -month_in_quarter)

    def get_next(self, date: datetime.date) -> datetime.date:
        try:
            return month_offset(self.get_prev(date), 3)
        except ValueError:
            return datetime.date.max


Year = _IntervalYear()
Quarter = _IntervalQuarter()
Month = _IntervalMonth()
Week = _IntervalWeek()
Day = _IntervalDay()

INTERVALS = {
    "year": Year,
    "yearly": Year,
    "quarter": Quarter,
    "quarterly": Quarter,
    "month": Month,
    "monthly": Month,
    "week": Week,
    "weekly": Week,
    "day": Day,
    "daily": Day,
}


def get_interval(value: str, fye: FiscalYearEnd) -> Interval | None:
    """The interval a name stands for under a fiscal year end, as in Fava 1.31.

    `fiscal_year` and `fiscal_quarter` exist only for a fiscal year that does
    not end on 12-31, and fiscal quarters only for one that starts on the
    first of a month; None otherwise, and for an unknown name.
    """
    lowered = value.lower()
    interval = INTERVALS.get(lowered)
    if interval is not None:
        return interval
    if fye == END_OF_YEAR:
        return None
    if lowered == "fiscal_year":
        return FiscalYear(fye)
    if lowered == "fiscal_quarter":
        try:
            return FiscalQuarter(fye)
        except FyeHasNoQuartersError:
            return None
    return None


class InvalidDateRangeError(ValueError):
    """End date needs to be after begin date."""

    def __init__(self) -> None:
        super().__init__("End date needs to be after begin date.")


def interval_ends(
    begin: datetime.date,
    end: datetime.date,
    interval: Interval,
    *,
    complete: bool,
) -> Iterator[datetime.date]:
    """Get interval ends.

    Yields:
        The ends of the intervals.
    """
    if begin >= end:
        raise InvalidDateRangeError
    current = interval.get_prev(begin) if complete else begin
    while current < end:
        yield current
        current = interval.get_next(current)
    yield current if complete else end


ONE_DAY = timedelta(days=1)


@dataclass(frozen=True)
class DateRange:
    """A range of dates, usually matching an interval."""

    #: The inclusive start date of this range of dates.
    begin: datetime.date
    #: The exclusive end date of this range of dates.
    end: datetime.date

    def __post_init__(self) -> None:
        if self.begin >= self.end:
            raise InvalidDateRangeError

    @property
    def end_inclusive(self) -> datetime.date:
        """The last day of this interval."""
        return self.end - ONE_DAY


@listify
def dateranges(
    begin: datetime.date,
    end: datetime.date,
    interval: Interval,
    *,
    complete: bool,
) -> Iterable[DateRange]:
    """Get date ranges for the given begin and end date.

    Args:
        begin: The begin date - the first interval date range will
               include this date
        end: The end date - the last interval will end on or after
             date
        interval: The type of interval to generate ranges for.
        complete: Whether to complete starting and ending intervals.

    Yields:
        Date ranges for all intervals of the given in the
    """
    ends = interval_ends(begin, end, interval, complete=complete)
    left, right = tee(ends)
    next(right, None)
    for interval_begin, interval_end in zip(left, right, strict=False):
        yield DateRange(interval_begin, interval_end)


def local_today() -> datetime.date:
    """Today as a date in the local timezone."""
    return datetime.date.today()


def month_offset(date: datetime.date, months: int) -> datetime.date:
    """Offsets a date by a given number of months.

    Maintains the day, unless that day is invalid when it will
    raise a ValueError

    """
    year_delta, month = divmod(date.month - 1 + months, 12)

    return date.replace(year=date.year + year_delta, month=month + 1)


def parse_fye_string(fye: str) -> FiscalYearEnd | None:
    """Parse a string option for the fiscal year end.

    Args:
        fye: The end of the fiscal year to parse.
    """
    match = re.match(r"^(?P<month>\d{2})-(?P<day>\d{2})$", fye)
    if not match:
        return None
    month = int(match.group("month"))
    day = int(match.group("day"))
    try:
        _ = datetime.date(2001, (month - 1) % 12 + 1, day)
        return FiscalYearEnd(month, day)
    except ValueError:
        return None


def days_in_daterange(
    start_date: datetime.date,
    end_date: datetime.date,
) -> Iterator[datetime.date]:
    """Yield a datetime for every day in the specified interval.

    Args:
        start_date: A start date.
        end_date: An end date (exclusive).

    Yields:
        All days between `start_date` to `end_date`.
    """
    for diff in range((end_date - start_date).days):
        yield start_date + timedelta(diff)
