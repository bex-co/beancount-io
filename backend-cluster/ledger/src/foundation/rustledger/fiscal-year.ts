import { utcDate } from "./utc-date";

/**
 * Fava 1.31's `FiscalYearEnd` (`fava/util/date.py`): the month and day a
 * fiscal year ends on. The month runs from 1 to 24; one above 12 ends the
 * year in the following calendar year (Japan's `15-31`: FY2025 runs from
 * 2025-04-01 to 2026-03-31). The `fiscal-year-end` option, the `FY` time
 * filter and the `years` vocabulary all read this one copy, so the year a
 * date is listed under is the year whose period holds it (w31-routine/211).
 */
export interface FiscalYearEnd {
  month: number;
  day: number;
}

/** Fava's default, `END_OF_YEAR = FiscalYearEnd(12, 31)`: calendar years. */
export const END_OF_YEAR: FiscalYearEnd = { month: 12, day: 31 };

/**
 * The ledger's `fiscal-year-end` option as the fiscal periods read it: the
 * year end in force as `MM-DD`, or why there is none. That is a declaration
 * they cannot read: the last one's value does not parse, or the option is
 * never declared but a near miss of its name is (w31-routine/326). Fava 1.31 lists
 * the error and keeps the calendar year, so `FY2026` reported calendar 2026
 * under the fiscal label; the fiscal periods refuse instead, as `bea` does.
 */
export type FiscalYearEndOption =
  | string
  | {
      problem: "is invalid" | "looks misspelled";
      /** Fava's error for each declaration at fault, at its `file:line`. */
      reasons: string[];
    };

/**
 * The year end an option gives the calendar periods and the `years` list:
 * Fava's, where an unreadable declaration leaves the calendar year.
 */
export function fiscalYearEndOf(option?: FiscalYearEndOption): FiscalYearEnd {
  return (typeof option === "string" && parseFyeString(option)) || END_OF_YEAR;
}

/**
 * Why a fiscal period cannot be read, or `undefined` when it can: `bea`'s
 * refusal (`_require_fiscal_year_end`) in one line. `undefinedPeriods` says
 * what the option left undefined, and `instead` what to pass without it.
 */
export function unreadableFiscalYearEndRefusal(
  option: FiscalYearEndOption | undefined,
  undefinedPeriods: string,
  instead: string,
): string | undefined {
  if (option === undefined || typeof option === "string") return undefined;
  return [
    `The ledger's fiscal-year-end option ${option.problem}, so ${undefinedPeriods}.`,
    ...option.reasons.map((reason) =>
      reason.endsWith(".") ? reason : `${reason}.`,
    ),
    `Declare the year end as MM-DD, such as "06-30", or ${instead}.`,
  ].join(" ");
}

/** The month of the year the fiscal year ends in (`month_of_year`). */
export function monthOfYear(fye: FiscalYearEnd): number {
  return ((fye.month - 1) % 12) + 1;
}

/** How many years the end lies past its fiscal year's number (`year_offset`). */
export function yearOffset(fye: FiscalYearEnd): number {
  return Math.floor((fye.month - 1) / 12);
}

/**
 * Port of `parse_fye_string`: an `MM-DD` whose month is 1–24 and whose day
 * exists in that month of the (non-leap) year 2001. Anything else is
 * `undefined`, and the caller keeps the calendar year, as Fava 1.31 does
 * (`FiscalYearEnd.__init__` refuses a month outside 1–24, and so does `bea`,
 * w5/809).
 */
export function parseFyeString(value: string): FiscalYearEnd | undefined {
  const match = /^(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const fye = { month: Number(match[1]), day: Number(match[2]) };
  if (fye.month < 1 || fye.month > 24) return undefined;
  const daysInMonth = utcDate(2001, monthOfYear(fye), 0).getUTCDate();
  if (fye.day < 1 || fye.day > daysInMonth) return undefined;
  return fye;
}

/**
 * The month and day a fiscal year starts on (`start_month_of_year`,
 * `start_day`): the day after the end, read in the (non-leap) year 2001, so
 * `02-28` starts on March 1 in every year.
 */
export function fiscalYearStart(fye: FiscalYearEnd): {
  month: number;
  day: number;
} {
  const start = utcDate(2001, monthOfYear(fye) - 1, fye.day + 1);
  return { month: start.getUTCMonth() + 1, day: start.getUTCDate() };
}

/**
 * Port of `FiscalYearEnd.fiscal_year`: the fiscal year a `YYYY-MM-DD` date is
 * in. The year starts on the day after the end, in month-of-year terms, so
 * `15-31` puts 2026-01-15 in FY2025 and `02-28` keeps leap day 2028-02-29 in
 * FY2028, whose period ends on February's last day.
 */
export function fiscalYearOf(fye: FiscalYearEnd, date: string): number {
  const [year, month, day] = date
    .split("-", 3)
    .map((part) => Number.parseInt(part, 10));
  const start = fiscalYearStart(fye);
  const afterStart =
    month > start.month || (month === start.month && day >= start.day);
  // Only a December 31 end starts the next year on January 1, where every
  // date is on or after the start and none moves forward.
  const wraps = start.month < monthOfYear(fye);
  return year + (afterStart && !wraps ? 1 : 0) - yearOffset(fye);
}

/**
 * Port of `FiscalYear.get_prev`: the first day of the fiscal year a date is
 * in. `FiscalYear.get_next` is the same day a year later. The `FY` time
 * filter and the `fiscal_year` report interval both read it (w31-routine/222).
 */
export function fiscalYearBegin(
  fye: FiscalYearEnd,
  date: { year: number; month: number; day: number },
): { year: number; month: number; day: number } {
  const start = fiscalYearStart(fye);
  const beforeStart =
    date.month < start.month ||
    (date.month === start.month && date.day < start.day);
  return {
    year: date.year - (beforeStart ? 1 : 0),
    month: start.month,
    day: start.day,
  };
}

/**
 * Fava's `FiscalQuarter` exists only for a fiscal year that starts on the
 * first of a month (`FyeHasNoQuartersError`): `04-05` starts on April 6 and
 * has none.
 */
export function hasFiscalQuarters(fye: FiscalYearEnd): boolean {
  return fiscalYearStart(fye).day === 1;
}

/**
 * `FiscalQuarter.get_prev`'s `month_in_quarter`: how many months `month`
 * lies past the first month of its fiscal quarter. The quarter starts on the
 * first of the month that many months back; the next one, three months on.
 */
export function monthInFiscalQuarter(
  fye: FiscalYearEnd,
  month: number,
): number {
  return (((month - fiscalYearStart(fye).month) % 3) + 3) % 3;
}
