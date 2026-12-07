import { DATE_TOKEN_START } from "./source-date";
import { utcDate } from "./utc-date";
import { SKIPPED_LINE } from "./tag-lines";
import { withStockLines } from "./stock-lines";

/**
 * A date that is no calendar day (w31-routine/259): `2026-02-30`, `0000-00-00`,
 * `2026-13-01`, `10000-01-01`, in any position stock's lexer reads a date.
 *
 * Beancount's lexer reads `[0-9]{4,}[-/][0-9]+[-/][0-9]+` as a date and
 * builds it with Python's `datetime.date`, each part read as a C `int`. A
 * day the calendar lacks is the lexer's `ValueError` (`day is out of range
 * for month`, `month must be in 1..12`, `year 0 is out of range`), and its
 * parser drops the directive or statement that holds it. rustledger 0.24.0
 * refused such a date only as a directive's own date. As a metadata or
 * `custom` value it read `null` (`2026-02-30`) or the difference of three
 * numbers (`10000-01-01` read 9998), and as a cost's date it took the
 * transaction's own date. Either way the transaction counted in every
 * hosted balance and in none of `bea check`'s or Fava's.
 *
 * `stockSyntaxErrors` reports stock's error at each date. `parseableFiles`
 * hands the engine no dated directive that holds one
 * (`withoutRefusedDateDirectives`), its own date included, so the engine's
 * own wording for that one gives way to stock's. `stockRefusesStatement`
 * refuses a stack statement that holds one, so it pushes or pops nothing.
 * A date inside a string, a `;` comment, an account, a tag, a link or a
 * number, and a line Beancount skips, are left alone. `verify:rustledger`
 * fails once the raw engine refuses these values itself, which is the cue
 * to delete this file.
 */

/** A date token, its year, month and day captured. */
const DATE_PARTS = String.raw`${DATE_TOKEN_START}(\d{4,})[-/](\d+)[-/](\d+)`;
/**
 * A line Beancount skips, a string (one that never closes runs to the end, so
 * nothing after its quote is read), a `;` comment, or a date token.
 */
const DATE_OR_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`^${SKIPPED_LINE}|"(?:[^"\\]|\\.)*(?:"|$)|;[^\n]*|${DATE_PARTS}`,
    "gmu",
  ),
);
/**
 * A date some part of which may be refused, the cheap test first: a year of
 * zeros or of five significant digits or more, a month of 0 or past 12, a
 * day of 0 or past 31, a day 29 to 31 of February, or the 31st of a 30-day
 * month. A ledger that writes none is read no further.
 */
const MAYBE_REFUSED_DATE =
  String.raw`\d{4}[-/](?:` +
  [
    String.raw`(?:0+|0*(?:1[3-9]|[2-9]\d|[1-9]\d{2,}))[-/]\d`,
    String.raw`\d+[-/](?:0+|0*(?:3[2-9]|[4-9]\d|[1-9]\d{2,}))(?!\d)`,
    String.raw`0*(?:2[-/]0*(?:29|3[01])|(?:[469]|11)[-/]0*31)(?!\d)`,
  ].join("|") +
  String.raw`)|(?<!\d)(?:0{4,}|0*[1-9]\d{4,})[-/]\d+[-/]\d`;
const MAYBE_REFUSED_DATE_RE = new RegExp(MAYBE_REFUSED_DATE, "u");
/**
 * Each line that starts with a date some part of which may be refused (see
 * {@link MAYBE_REFUSED_DATE_RE}), to its end: the cheap test for a column-0
 * date stock's lexer refuses (w31-routine/270).
 */
export const LINE_START_MAYBE_REFUSED_DATE_RE = withStockLines(
  new RegExp(String.raw`^(?:${MAYBE_REFUSED_DATE})[^\n]*`, "gmu"),
);

/**
 * Why Python's `datetime.date` refuses the date `year`, `month`, `day`, in its
 * words, or `undefined` when it is a calendar day. Stock's lexer, its
 * document discovery and beanquery's date literals all raise these.
 */
export function stockDateRefusal(
  year: number,
  month: number,
  day: number,
): string | undefined {
  if (year < 1 || year > 9999) return `year ${year} is out of range`;
  if (month < 1 || month > 12) return "month must be in 1..12";
  if (day < 1 || day > utcDate(year, month, 0).getUTCDate()) {
    return "day is out of range for month";
  }
  return undefined;
}

/**
 * The calendar day nearest `year`, `month`, `day`, as `YYYY-MM-DD`: the year
 * kept within 1–9999, then the month within 1–12, then the day within the
 * month, for a hint to name a real date.
 */
export function nearestCalendarDay(
  year: number,
  month: number,
  day: number,
): string {
  const y = Math.min(Math.max(year, 1), 9999);
  const m = Math.min(Math.max(month, 1), 12);
  const d = Math.min(Math.max(day, 1), utcDate(y, m, 0).getUTCDate());
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A date part as the C `int` stock's lexer reads it into: its low 32 bits, signed. */
const cInt = (digits: string) =>
  digits.length < 10
    ? Number(digits)
    : Number(BigInt.asIntN(32, BigInt(digits)));

/**
 * A date stock's lexer refuses: where it starts, as written, stock's reason,
 * and the calendar day nearest it.
 */
export interface RefusedDate {
  offset: number;
  date: string;
  reason: string;
  nearest: string;
}

/** Each date token stock's lexer reads in `source` and refuses, in order. */
export function refusedDates(source: string): RefusedDate[] {
  if (!MAYBE_REFUSED_DATE_RE.test(source)) return [];
  const found: RefusedDate[] = [];
  for (const match of source.matchAll(DATE_OR_TOKEN_RE)) {
    const [date, year, month, day] = match;
    if (year === undefined) continue;
    const [y, m, d] = [cInt(year), cInt(month!), cInt(day!)];
    const reason = stockDateRefusal(y, m, d);
    if (reason === undefined) continue;
    found.push({
      offset: match.index,
      date,
      reason,
      nearest: nearestCalendarDay(y, m, d),
    });
  }
  return found;
}

/** Whether `text` holds a date stock's lexer refuses. */
export function holdsRefusedDate(text: string): boolean {
  return refusedDates(text).length > 0;
}
