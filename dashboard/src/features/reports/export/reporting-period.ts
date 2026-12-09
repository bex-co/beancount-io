import type { StatementKind } from "./model";
import type { ChartInterval } from "@/common/types/chart";
import {
  END_OF_YEAR,
  fiscalPeriodStart,
  fiscalYearStart,
  isFiscalInterval,
  type FiscalYearEnd,
} from "@/common/lib/fava-options/fiscal-year";

export interface StatementReportingPeriod {
  startDate: string | null;
  endDate: string | null;
  asOfDate: string | null;
  isExplicit: boolean;
  selection: string;
}

interface DateRange {
  start: Date;
  endExclusive: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `Date.UTC` without its remap of years 0–99 to 1900–1999, which made a real
 * `0099-08` selection unresolvable (w4/283). Out-of-range months and days
 * roll over as they do there.
 */
function utcInstant(year: number, monthIndex: number, day: number): Date {
  const value = new Date(0);
  value.setUTCFullYear(year, monthIndex, day);
  return value;
}

/**
 * Whether `value` is a date the engines can hold: Fava's `datetime.date` and
 * the backend's `isIsoDate` both refuse years outside 1–9999, so a selection
 * resolving there is not a period the numbers cover.
 */
function isCoverableDate(value: Date): boolean {
  const year = value.getUTCFullYear();
  return year >= 1 && year <= 9999;
}

function utcDate(year: number, month: number, day: number): Date | null {
  // Year 0 reaches every token branch through here (and fiscal periods through
  // `fiscalPeriod`'s year-before arithmetic): reject it where the engines do
  // instead of labeling an explicit period no report can hold.
  if (year < 1 || year > 9999) return null;
  const value = utcInstant(year, month - 1, day);
  return value.getUTCFullYear() === year &&
    value.getUTCMonth() === month - 1 &&
    value.getUTCDate() === day
    ? value
    : null;
}

function addDays(value: Date, days: number): Date {
  return new Date(value.getTime() + days * DAY_MS);
}

function addMonths(value: Date, months: number): Date {
  return utcInstant(value.getUTCFullYear(), value.getUTCMonth() + months, 1);
}

function addYears(value: Date, years: number): Date {
  return utcInstant(
    value.getUTCFullYear() + years,
    value.getUTCMonth(),
    value.getUTCDate(),
  );
}

function toISODate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function isoWeekStart(year: number, week: number): Date | null {
  if (week < 1 || week > 53) return null;
  const januaryFourth = utcDate(year, 1, 4);
  if (!januaryFourth) return null;
  const mondayOffset = (januaryFourth.getUTCDay() + 6) % 7;
  const start = addDays(januaryFourth, -mondayOffset + (week - 1) * 7);
  const thursday = addDays(start, 3);
  return thursday.getUTCFullYear() === year ? start : null;
}

function fiscalPeriod(
  year: number,
  fiscalYearEnd: FiscalYearEnd,
  quarter?: number,
): DateRange | null {
  // Fava's floor-modulo (`(month - 1) % 12 + 1` in Python): `00-31` is a
  // valid year end meaning December, so month 0 must wrap to 12, which JS's
  // truncating `%` does not do on its own.
  const monthOfYear = ((((fiscalYearEnd.month - 1) % 12) + 12) % 12) + 1;
  const yearOffset = Math.floor((fiscalYearEnd.month - 1) / 12);
  // A day the end's month never holds (`02-30`) is no period, as Fava's own
  // date read refuses it; the non-leap 2001 read keeps leap years out of it.
  if (utcDate(2001, monthOfYear, fiscalYearEnd.day) === null) return null;
  // Fava's `begin_year_for_year`: the calendar year the fiscal year begins
  // in. Built directly so a year-0 intermediate never rejects a period the
  // engines can hold: a whole `FY0001` under `06-30` starts in year 0 (which
  // the caller refuses as uncovered), but its `Q3` starts in year 1, as
  // Fava's lazy quarter read answers. `utcInstant` (not `utcDate`) holds the
  // intermediate; the leap-day special case it replaced is gone, since the
  // start is read in non-leap 2001 terms, never as day-after in situ.
  const { month: startMonth, day: startDay } = fiscalYearStart(fiscalYearEnd);
  const wraps = startMonth < monthOfYear;
  let start = utcInstant(
    year - 1 + (wraps ? 1 : 0) + yearOffset,
    startMonth - 1,
    startDay,
  );

  if (quarter === undefined) {
    return { start, endExclusive: addYears(start, 1) };
  }
  if (quarter < 1 || quarter > 4 || start.getUTCDate() !== 1) return null;
  start = addMonths(start, (quarter - 1) * 3);
  return { start, endExclusive: addMonths(start, 3) };
}

function parseDateToken(
  token: string,
  fiscalYearEnd: FiscalYearEnd,
): DateRange | null {
  const value = token.trim().toLowerCase();
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match) {
    const start = utcDate(Number(match[1]), Number(match[2]), Number(match[3]));
    return start ? { start, endExclusive: addDays(start, 1) } : null;
  }

  match = /^(\d{4})-(\d{2})$/.exec(value);
  if (match) {
    const start = utcDate(Number(match[1]), Number(match[2]), 1);
    return start ? { start, endExclusive: addMonths(start, 1) } : null;
  }

  match = /^(\d{4})$/.exec(value);
  if (match) {
    const start = utcDate(Number(match[1]), 1, 1);
    return start ? { start, endExclusive: addYears(start, 1) } : null;
  }

  match = /^(\d{4})-q([1-4])$/.exec(value);
  if (match) {
    const start = utcDate(Number(match[1]), (Number(match[2]) - 1) * 3 + 1, 1);
    return start ? { start, endExclusive: addMonths(start, 3) } : null;
  }

  match = /^(\d{4})-w(\d{2})$/.exec(value);
  if (match) {
    const start = isoWeekStart(Number(match[1]), Number(match[2]));
    return start ? { start, endExclusive: addDays(start, 7) } : null;
  }

  match = /^fy(\d{4})(?:-q([1-4]))?$/.exec(value);
  if (match) {
    return fiscalPeriod(
      Number(match[1]),
      fiscalYearEnd,
      match[2] ? Number(match[2]) : undefined,
    );
  }

  return null;
}

/** Parse the same concrete date forms accepted by Fava's time filter. */
export function parseConcreteTimeFilter(
  timeFilter: string,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): { startDate: string; endDate: string } | null {
  const selection = timeFilter.trim();
  if (!selection) return null;

  const rangeMatch = /^(.*?)(?:-|to)(?=\s*(?:fy)*\d{4})(.*)$/i.exec(selection);
  const startRange = parseDateToken(
    rangeMatch?.[1] ?? selection,
    fiscalYearEnd,
  );
  const endRange = rangeMatch
    ? parseDateToken(rangeMatch[2], fiscalYearEnd)
    : startRange;
  if (!startRange || !endRange || startRange.start >= endRange.endExclusive) {
    return null;
  }

  // Week arithmetic from a late-9999 start (and any future arithmetic past
  // New Year 10000) leaves `endExclusive` past what `toISOString` renders in
  // four digits, slicing an expanded year into garbage like `+010000-01`.
  // The engines cannot hold those days either, so the selection is one the
  // export cannot date, not a period ending then.
  const endDate = addDays(endRange.endExclusive, -1);
  if (!isCoverableDate(startRange.start) || !isCoverableDate(endDate)) {
    return null;
  }

  return {
    startDate: toISODate(startRange.start),
    endDate: toISODate(endDate),
  };
}

function validReportDates(reportDates: readonly string[]): string[] {
  return [
    ...new Set(
      reportDates.filter((value) => {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
        return Boolean(
          match &&
          utcDate(Number(match[1]), Number(match[2]), Number(match[3])),
        );
      }),
    ),
  ].sort();
}

function intervalStart(
  reportDate: string,
  interval: ChartInterval | undefined,
  fiscalYearEnd: FiscalYearEnd,
): string | null {
  const [year, month, day] = reportDate.split("-").map(Number);
  const value = utcDate(year, month, day);
  if (!value || !interval) return null;

  if (isFiscalInterval(interval)) {
    const start = fiscalPeriodStart(
      { year, month, day },
      interval,
      fiscalYearEnd,
    );
    const first = utcDate(start.year, start.month, start.day);
    return first ? toISODate(first) : null;
  }
  if (interval === "yearly") return toISODate(utcDate(year, 1, 1)!);
  if (interval === "quarterly") {
    return toISODate(utcDate(year, Math.floor((month - 1) / 3) * 3 + 1, 1)!);
  }
  if (interval === "monthly") return toISODate(utcDate(year, month, 1)!);
  if (interval === "weekly") {
    const mondayOffset = (value.getUTCDay() + 6) % 7;
    return toISODate(addDays(value, -mondayOffset));
  }
  return reportDate;
}

/** A shortened bucket stops before the next interval starts. */
export function isPartialPeriodEnd(
  date: string,
  interval: ChartInterval,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): boolean {
  if (interval === "daily") return false;
  const [year, month, day] = date.split("-").map(Number);
  const end = utcDate(year, month, day);
  if (!end) return false;
  const next = addDays(end, 1);
  if (!isCoverableDate(next)) return false;
  const nextDay = toISODate(next);
  return intervalStart(nextDay, interval, fiscalYearEnd) !== nextDay;
}

/**
 * The date a statement without an explicit time selection runs through.
 *
 * Report dates are chart buckets: unfiltered, the last one ends with the
 * period holding the newest entry, so it can fall after the day the statement
 * is generated and it moves whenever the chart interval changes. An unfiltered
 * statement already includes every entry, so date it on its generation day —
 * unless its last bucket starts after that day, which proves the ledger holds
 * future-dated entries the date must still cover.
 */
function implicitThroughDate(
  latestDate: string | null,
  generatedOn: string | null,
  interval: ChartInterval | undefined,
  fiscalYearEnd: FiscalYearEnd,
): string | null {
  if (latestDate === null || generatedOn === null) return latestDate;
  const latestBucketStart =
    intervalStart(latestDate, interval, fiscalYearEnd) ?? latestDate;
  return latestBucketStart > generatedOn ? latestDate : generatedOn;
}

export function resolveReportingPeriod({
  kind,
  timeFilter,
  reportDates,
  generatedOn,
  fiscalYearEnd,
  interval,
}: {
  kind: StatementKind;
  timeFilter: string;
  reportDates: readonly string[];
  /** Local calendar day (`YYYY-MM-DD`) the statement is generated on. */
  generatedOn: string | null;
  fiscalYearEnd?: FiscalYearEnd;
  interval?: ChartInterval;
}): StatementReportingPeriod {
  const selection = timeFilter.trim();
  const fye = fiscalYearEnd ?? END_OF_YEAR;
  const explicit = parseConcreteTimeFilter(selection, fye);
  const validDates = validReportDates(reportDates);
  const throughDate = implicitThroughDate(
    validDates.at(-1) ?? null,
    generatedOn,
    interval,
    fye,
  );

  /**
   * A selection the concrete parser cannot resolve — a relative token such as
   * `year-1`, or a partial-period expression — is not the same as no selection
   * at all. The backend resolved it and filtered the numbers accordingly, so
   * falling through to the generation day would date a 2025 statement as
   * covering activity through today. Leave the bounds unknown and keep the raw
   * selection; the unavailable-date and internal-draft notices already say so
   * truthfully. The genuinely unfiltered path below is unchanged.
   */
  if (selection !== "" && explicit === null) {
    return {
      startDate: null,
      endDate: null,
      asOfDate: null,
      isExplicit: false,
      selection,
    };
  }

  if (kind === "balance_sheet") {
    return {
      startDate: null,
      endDate: null,
      asOfDate: explicit?.endDate ?? throughDate,
      isExplicit: explicit !== null,
      selection,
    };
  }

  /**
   * Report dates are chart buckets, and the API sends only each bucket's end,
   * so the first one says which period the first entry falls in, not the day
   * it is dated: the start it gave moved with the chart interval, up to a year
   * early (w5/1290). With no selection the statement starts with the ledger's
   * first entry, which the page's data cannot date, so leave it unknown.
   */
  return {
    startDate: explicit?.startDate ?? null,
    endDate: explicit?.endDate ?? throughDate,
    asOfDate: null,
    isExplicit: explicit !== null,
    selection,
  };
}
