import { BadUserInputError, echoValue } from "@/shared/errors";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The calendar check every date parser shares, so a fix lands once: `new
 * Date` rolls `2026-02-30` over into March rather than refusing it, and
 * `Date.UTC` maps years 0–99 to 1900–1999, which refused every valid
 * 0001–0099 date as off the calendar (w4/m38, w31-routine/060) — `setUTCFullYear`
 * keeps the year. Year 0000 is not a Beancount date and stays refused.
 * Returns the date when the parts form a real calendar date, `undefined`
 * otherwise; the caller reports the refusal in its own words.
 */
export function toCalendarDate(
  year: number,
  month: number,
  day: number,
): Date | undefined {
  if (year < 1) return undefined;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  ) {
    return date;
  }
  return undefined;
}

/**
 * A directive's date as a `Date`, or a refusal the caller can act on.
 *
 * A directive date arrives as a bare string. `new Date("2026-13-45")` is an
 * Invalid Date, and the file router's `toISOString()` on it throws a
 * `RangeError` — which every surface reported as a server fault for what is a
 * typo in the request (w5/033).
 */
export function parseDirectiveDate(value: string, label = "date"): Date {
  const match = ISO_DATE.exec(value);
  if (match) {
    const [year, month, day] = match.slice(1).map(Number);
    const date = toCalendarDate(year, month, day);
    if (date) return date;
  }
  throw new BadUserInputError(
    `${label} "${echoValue(value)}" is not a calendar date; use YYYY-MM-DD`,
    "date",
  );
}
