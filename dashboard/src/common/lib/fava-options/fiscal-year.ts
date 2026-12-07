import { CHART_INTERVALS, type ChartInterval } from "@/common/types/chart";

/**
 * Fava's `fiscal-year-end` option, as `GetLedger` returns it: the month and
 * day a fiscal year ends on. The month runs from 1 to 24; one above 12 ends
 * the year in the following calendar year (Japan's `15-31`: FY2025 runs from
 * 2025-04-01 to 2026-03-31).
 */
export interface FiscalYearEnd {
  month: number;
  day: number;
}

/** Fava's default, `END_OF_YEAR = FiscalYearEnd(12, 31)`: calendar years. */
export const END_OF_YEAR: FiscalYearEnd = { month: 12, day: 31 };

type FiscalInterval = Extract<ChartInterval, "fiscal_year" | "fiscal_quarter">;

/** A civil date, read from `YYYY-MM-DD` without any time zone. */
interface CivilDate {
  year: number;
  month: number;
  day: number;
}

/**
 * The month of the year the fiscal year ends in. Python's floor modulo, so a
 * month of 0 still wraps to December.
 */
function monthOfYear(fye: FiscalYearEnd): number {
  return ((((fye.month - 1) % 12) + 12) % 12) + 1;
}

/** How many years the end lies past its fiscal year's number. */
function yearOffset(fye: FiscalYearEnd): number {
  return Math.floor((fye.month - 1) / 12);
}

/**
 * The month and day a fiscal year starts on: the day after the end, read in
 * the (non-leap) year 2001, so `02-28` starts on March 1 in every year.
 */
export function fiscalYearStart(fye: FiscalYearEnd): {
  month: number;
  day: number;
} {
  const start = new Date(Date.UTC(2001, monthOfYear(fye) - 1, fye.day + 1));
  return { month: start.getUTCMonth() + 1, day: start.getUTCDate() };
}

const CALENDAR_INTERVALS = CHART_INTERVALS.filter(
  (interval) => interval !== "fiscal_year" && interval !== "fiscal_quarter",
);

const WITHOUT_FISCAL_QUARTERS = CHART_INTERVALS.filter(
  (interval) => interval !== "fiscal_quarter",
);

/**
 * Fava 1.31's `FiscalYearEnd.available_intervals`: the fiscal groupings exist
 * only for a year that does not end on 12-31, and fiscal quarters only for one
 * that starts on the first of a month (`04-05` starts on April 6 and has
 * none). The hosted reports refuse the rest (w31-routine/222), so a selector offers
 * exactly these, in Fava's order.
 */
export function availableChartIntervals(
  fye: FiscalYearEnd | null | undefined,
): readonly ChartInterval[] {
  const end = fye ?? END_OF_YEAR;
  if (end.month === END_OF_YEAR.month && end.day === END_OF_YEAR.day) {
    return CALENDAR_INTERVALS;
  }
  return fiscalYearStart(end).day === 1
    ? CHART_INTERVALS
    : WITHOUT_FISCAL_QUARTERS;
}

/** Whether an interval is one of the two fiscal groupings. */
export function isFiscalInterval(
  interval: ChartInterval | undefined,
): interval is FiscalInterval {
  return interval === "fiscal_year" || interval === "fiscal_quarter";
}

/**
 * Port of `FiscalYearEnd.fiscal_year`: the fiscal year a date is in. The year
 * starts on the day after the end, so `03-31` puts 2026-03-31 in FY2026 and
 * 2026-04-01 in FY2027.
 */
function fiscalYearOf(fye: FiscalYearEnd, date: CivilDate): number {
  const start = fiscalYearStart(fye);
  const afterStart =
    date.month > start.month ||
    (date.month === start.month && date.day >= start.day);
  // Only a December 31 end starts the next year on January 1, where every
  // date is on or after the start and none moves forward.
  const wraps = start.month < monthOfYear(fye);
  return date.year + (afterStart && !wraps ? 1 : 0) - yearOffset(fye);
}

/** How many months a month lies past the first month of its fiscal year. */
function monthsIntoFiscalYear(fye: FiscalYearEnd, month: number): number {
  return (((month - fiscalYearStart(fye).month) % 12) + 12) % 12;
}

/**
 * The label Fava gives a fiscal period's date: `FY2026` for `fiscal_year`,
 * `FY2026-Q1` for `fiscal_quarter`. A report's bucket carries the last day of
 * its period, which always lies inside the period it names.
 */
export function formatFiscalPeriod(
  date: CivilDate,
  interval: FiscalInterval,
  fye: FiscalYearEnd,
): string {
  const year = `FY${String(fiscalYearOf(fye, date)).padStart(4, "0")}`;
  if (interval === "fiscal_year") return year;
  return `${year}-Q${Math.floor(monthsIntoFiscalYear(fye, date.month) / 3) + 1}`;
}

/**
 * The first day of the fiscal period holding a date: Fava's `FiscalYear` and
 * `FiscalQuarter` `get_prev`. A fiscal quarter opens on the first of a month
 * (only a year that starts on one has quarters).
 */
export function fiscalPeriodStart(
  date: CivilDate,
  interval: FiscalInterval,
  fye: FiscalYearEnd,
): CivilDate {
  const start = fiscalYearStart(fye);
  if (interval === "fiscal_quarter") {
    const back = monthsIntoFiscalYear(fye, date.month) % 3;
    const monthIndex = date.year * 12 + date.month - 1 - back;
    return {
      year: Math.floor(monthIndex / 12),
      month: (monthIndex % 12) + 1,
      day: 1,
    };
  }
  const beforeStart =
    date.month < start.month ||
    (date.month === start.month && date.day < start.day);
  return {
    year: date.year - (beforeStart ? 1 : 0),
    month: start.month,
    day: start.day,
  };
}
