import {
  addDays as addCalendarDays,
  addMonths as addCalendarMonths,
  addQuarters,
  addWeeks,
  addYears as addCalendarYears,
  isValid,
} from "date-fns";
import {
  calendarToIsoDate,
  isoDateToCalendar,
} from "@/common/components/ui/date-picker-utils";
import { formatDateAxis } from "@/common/lib/chart/chart";
import {
  END_OF_YEAR,
  fiscalYearStart,
  type FiscalYearEnd,
} from "./fiscal-year";
import type { ChartInterval } from "@/common/types/chart";

interface DateRange {
  start: Date;
  endExclusive: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const DECIMAL_DIGIT = /^\p{Nd}$/u;

/**
 * Every decimal digit in any script (`٢٠٢٦`, `۲۰۲۶`, …) as ASCII, as Python's
 * `\d` reads them and the ledger's lexer does: Unicode encodes each script's
 * 0–9 as one run, so a digit's value is its distance from the run's start.
 * A period typed with such digits is the period the server filters by; read
 * as ASCII only, this mirror refused the whole filter (and left an offset's
 * digits behind as a stray refinement).
 */
export function asciiDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    let zero = code;
    while (DECIMAL_DIGIT.test(String.fromCodePoint(zero - 1))) zero -= 1;
    return String((code - zero) % 10);
  });
}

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
export function isCoverableDate(value: Date): boolean {
  const year = value.getUTCFullYear();
  return year >= 1 && year <= 9999;
}

export function utcDate(year: number, month: number, day: number): Date | null {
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

export function addDays(value: Date, days: number): Date {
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

export function toISODate(value: Date): string {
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

  // Fava refines a year by a NUMBER of one to three digits, so `2010-3-15`,
  // `2026-3` and `2026-012` are periods it reads; `utcDate` still refuses the
  // month and day values no calendar holds.
  let match = /^(\d{4})-(\d{1,3})-(\d{1,3})$/.exec(value);
  if (match) {
    const start = utcDate(Number(match[1]), Number(match[2]), Number(match[3]));
    return start ? { start, endExclusive: addDays(start, 1) } : null;
  }

  match = /^(\d{4})-(\d{1,3})$/.exec(value);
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
  // The ledger's lexer skips whitespace between tokens, so a dash may carry
  // spaces on either side: `2026 - 03` refines, `2026-01 - 2026-03` ranges.
  // Closing the spaces up front lets the token regexes below read both.
  const selection = asciiDigits(timeFilter.trim()).replace(/\s*-\s*/g, "-");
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

/**
 * A relative word with its optional offset. The offset takes one to three
 * digits, as the ledger service's grammar does: `month-2` is two months ago,
 * while `month-2027` is this month through 2027. The fiscal words also take
 * the `İ`/`ı`/`ſ` spellings Python's IGNORECASE reads as `i`/`s`, as the
 * ledger's lexer does.
 */
const WORD = String.raw`(f[i\u0130\u0131][s\u017f]cal_quarter|f[i\u0130\u0131][s\u017f]cal_year|quarter|month|week|year|day)(?:\s*([+-])\s*(\d{1,3})(?!\d))?`;
/** The word in parentheses (`(month-1)`) or bare (`month-1`). */
const RELATIVE_WORD = new RegExp(String.raw`\(\s*${WORD}\s*\)|${WORD}`, "giu");

/** How far each word steps, and the period label its day is named by. */
const WORDS: Record<
  string,
  { step: (date: Date, amount: number) => Date; interval: ChartInterval }
> = {
  day: { step: addCalendarDays, interval: "daily" },
  week: { step: addWeeks, interval: "weekly" },
  month: { step: addCalendarMonths, interval: "monthly" },
  quarter: { step: addQuarters, interval: "quarterly" },
  year: { step: addCalendarYears, interval: "yearly" },
  fiscal_year: { step: addCalendarYears, interval: "fiscal_year" },
  fiscal_quarter: { step: addQuarters, interval: "fiscal_quarter" },
};

/**
 * Replace a Time filter's relative words (`day`, `week`, `month`, `quarter`,
 * `year`, `fiscal_year`, `fiscal_quarter`, each with an optional `+N` or `-N`,
 * in parentheses or not) with the period each names on `today`, as the ledger
 * service reads them: `day-30 - day` becomes `2026-11-01 - 2026-12-01`, and
 * `(month)-10` becomes `2026-12-10`. The result is for
 * `parseConcreteTimeFilter`; a word that names nothing is left in place, so
 * that parse refuses it as before.
 */
export function resolveRelativeTimeFilter(
  timeFilter: string,
  today: string,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): string {
  const day = isoDateToCalendar(today);
  if (!isValid(day)) return timeFilter;
  // Digits first, as in `parseConcreteTimeFilter`: an offset typed with
  // non-ASCII digits is still an offset, not a refinement left behind.
  timeFilter = asciiDigits(timeFilter);
  // Fiscal quarters exist only for a year that starts on the first of a
  // month, as on the server.
  const hasFiscalQuarters = fiscalYearStart(fiscalYearEnd).day === 1;
  return timeFilter.replace(
    RELATIVE_WORD,
    (text, ...groups: Array<string | undefined>) => {
      const [word, sign, digits] = groups[0]
        ? groups.slice(0, 3)
        : groups.slice(3, 6);
      const name = word!.toLowerCase();
      const offset = digits ? Number(digits) * (sign === "-" ? -1 : 1) : 0;
      // A fiscal word spelled with İ, ı or ſ is taken by the ledger's lexer
      // but lower-cases to no variable name, so Fava reads it as a day
      // period, offset in days — never as the fiscal period it folds to.
      const folded = word!
        .replace(/[\u0130\u0131]/g, "i")
        .replace(/\u017f/g, "s")
        .toLowerCase();
      if (
        (folded === "fiscal_year" || folded === "fiscal_quarter") &&
        name !== folded
      ) {
        return formatDateAxis(
          calendarToIsoDate(addCalendarDays(day, offset)),
          "daily",
          fiscalYearEnd,
        );
      }
      if (name === "fiscal_quarter" && !hasFiscalQuarters) return text;
      const { step, interval } = WORDS[name]!;
      return formatDateAxis(
        calendarToIsoDate(step(day, offset)),
        interval,
        fiscalYearEnd,
      );
    },
  );
}

/**
 * The dates a Time filter covers, read as the server reads it: `FY…` by the
 * ledger's `fiscal-year-end` (w5/1280), and relative words on the server's
 * day, the UTC date (w5/1322). Null when it names no concrete range.
 */
export function readTimeFilter(
  timeFilter: string,
  fiscalYearEnd: FiscalYearEnd | undefined,
  now = new Date(),
): { startDate: string; endDate: string } | null {
  return parseConcreteTimeFilter(
    resolveRelativeTimeFilter(
      timeFilter,
      now.toISOString().slice(0, 10),
      fiscalYearEnd,
    ),
    fiscalYearEnd,
  );
}
