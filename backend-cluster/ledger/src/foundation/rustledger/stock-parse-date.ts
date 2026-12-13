import type { QueryResult } from "@rustledger/wasm";
import {
  type ArgSpan,
  callSpans,
  unwrappedStringLiteral,
} from "./bql-call-args";
import { stockDateRefusal } from "./refused-dates";

/**
 * BQL `parse_date()` with one argument read as stock reads a short year
 * (w31-routine/327).
 *
 * Stock beanquery 0.2.0 reads one argument with `dateutil.parser.parse`. It
 * puts a one- or two-digit year in the century within 50 years of today, and
 * reads three short numbers month first unless the first one cannot be a
 * month. rustledger 0.24.0 tries ISO, then `%Y/%m/%d`, `%m-%d-%Y`,
 * `%m/%d/%Y`, `%B %d %Y`, `%b %d %Y`, `%d %B %Y` and `%d %b %Y`, and chrono's
 * `%Y` takes a year of any width. So `12/31/25` read `0025-12-31`, `4/7/26`
 * `0004-07-26` (year first), and `July 2026` `0026-07-20` (day `20`, year
 * `26`), and `WHERE date >= parse_date('1/1/16')` kept every row. A year of
 * four digits, and the two-argument form, read as stock.
 *
 * - A string literal in one of these shapes reads as stock reads it, with
 *   today's year for the century, and runs as that date in ISO form:
 *   `M/D/Y` and `M-D-Y` with one- or two-digit numbers (`13/12/25` is day
 *   first and `32/12/25` year first, as in stock); `Mon D Y` and `D Mon Y`
 *   with a year below 100; and `Mon YYYY`, which takes today's day, clamped to
 *   the month, as stock does. A month is any name `dateutil` knows, `Sept`
 *   included. One whose reading is no date is refused before the query runs,
 *   as stock refuses it when it compiles the query
 *   ({@link parseDateLiteralError}): `31/4/26` is the 31st of April.
 * - Any other argument, a column, a `meta()` value or another literal, runs
 *   as `parse_date(subst('^00', MARK, str(parse_date(x))))`. A date the engine
 *   reads in a year before 100 then fails to parse, and the refusal names the
 *   two-argument form. Every other value reads as before: a NULL, a date or
 *   an unreadable string fails the inner call, with the engine's own words.
 *   The engine compiles the pattern on every row (about 4 µs each). A literal
 *   already in `YYYY-MM-DD` form reads the same in both and stays as written.
 *
 * The engine's query path runs this before its other rewrites, and their
 * retry as written keeps it, so no retry reads a short year as the engine
 * does. An unaliased call keeps its column name. The BQL oracle pins the
 * answers against stock (`scripts/bql-oracle/`, `source: w31-routine/327`). Remove
 * this once the engine reads a short year as stock does: `verify:rustledger`
 * checks the raw engine and fails when it does.
 */

/** The month names `dateutil.parser.parserinfo` reads, in lower case. */
const MONTHS: ReadonlyMap<string, number> = new Map([
  ["jan", 1],
  ["january", 1],
  ["feb", 2],
  ["february", 2],
  ["mar", 3],
  ["march", 3],
  ["apr", 4],
  ["april", 4],
  ["may", 5],
  ["jun", 6],
  ["june", 6],
  ["jul", 7],
  ["july", 7],
  ["aug", 8],
  ["august", 8],
  ["sep", 9],
  ["sept", 9],
  ["september", 9],
  ["oct", 10],
  ["october", 10],
  ["nov", 11],
  ["november", 11],
  ["dec", 12],
  ["december", 12],
]);

/** `12/31/25`, `4-7-26`: three numbers of one or two digits, one separator. */
const NUMERIC = /^([0-9]{1,2})([/-])([0-9]{1,2})\2([0-9]{1,2})$/;
/** `Jul 4 26`, `Jul4 0026`: a month, a day, and a year below 100. */
const MONTH_FIRST = /^([A-Za-z]+)\s*([0-9]{1,2})\s+(0*[0-9]{1,2})$/;
/** `4 Jul 26`, `4Jul26`: a day, a month, and a year below 100. */
const DAY_FIRST = /^([0-9]{1,2})(\s*)([A-Za-z]+)\s*(0*[0-9]{1,2})$/;
/** `July 2026`, `Jul 202`: a month and one number of three to five digits. */
const MONTH_YEAR = /^([A-Za-z]+)\s*([0-9]{3,5})$/;

/** The engine and stock read a literal in this form alike. */
const ISO_DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/**
 * Written into a date the engine reads before the year 100, so it fails to
 * parse. `finish` replaces the engine's error.
 */
const MARK = "~before-100~";
const GUARD_OPEN = `subst('^00', '${MARK}00', str(parse_date(`;
const GUARD_CLOSE = ")))";
const GUARD_ERROR = new RegExp(
  `PARSE_DATE: cannot parse '${MARK}([0-9]{4}-[0-9]{2}-[0-9]{2})' \\([^)]*\\)`,
  "g",
);

type Day = { year: number; month: number; day: number };

/**
 * Stock's reading of `text` when it is a short-year shape (see the module
 * comment), checked or not, or `undefined` for any other text. `today` is
 * `YYYY-MM-DD`.
 */
export function stockShortYearReading(
  text: string,
  today: string,
): Day | undefined {
  const [thisYear = 0, , thisDay = 1] = today.split("-").map(Number);
  const value = text.trim();
  let match = NUMERIC.exec(value);
  if (match !== null) {
    const [a, b, c] = [match[1], match[3], match[4]].map(Number) as [
      number,
      number,
      number,
    ];
    // dateutil's `resolve_ymd` with no field known to be the year.
    if (a > 31) return day(thisYear, a, b, c);
    if (a > 12) return day(thisYear, c, b, a);
    return day(thisYear, c, a, b);
  }
  match = MONTH_FIRST.exec(value);
  const firstMonth = match === null ? undefined : monthOf(match[1]);
  if (match !== null && firstMonth !== undefined) {
    const [a, b] = [Number(match[2]), Number(match[3])];
    return a > 31
      ? day(thisYear, a, firstMonth, b)
      : day(thisYear, b, firstMonth, a);
  }
  match = DAY_FIRST.exec(value);
  const secondMonth = match === null ? undefined : monthOf(match[3]);
  if (match !== null && secondMonth !== undefined) {
    const [a, b] = [Number(match[1]), Number(match[4])];
    if (a <= 31) return day(thisYear, b, secondMonth, a);
    // A number written against the month must be a day in dateutil; a
    // year there fails it (`32Jul26`), and the engine fails it too.
    if (match[2] === "") return undefined;
    return day(thisYear, a, secondMonth, b);
  }
  match = MONTH_YEAR.exec(value);
  const month = match === null ? undefined : monthOf(match[1]);
  if (match !== null && month !== undefined) {
    // One number up to 31 is that day of this year, as `July 31` is. Past
    // that it is the year, and the day is today's, clamped to the month.
    const number = Number(match[2]);
    if (number <= 31) return { year: thisYear, month, day: number };
    const year = number > 100 ? number : convertYear(number, thisYear);
    return { year, month, day: Math.min(thisDay, daysIn(year, month)) };
  }
  return undefined;
}

/** The days in `month` of `year`, any year from 1 on. */
function daysIn(year: number, month: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 0);
  return date.getUTCDate();
}

function monthOf(name: string | undefined): number | undefined {
  return name === undefined ? undefined : MONTHS.get(name.toLowerCase());
}

/** `year`, `month`, `day`, with a year below 100 put in its century. */
function day(thisYear: number, year: number, month: number, d: number): Day {
  return { year: convertYear(year, thisYear), month, day: d };
}

/** dateutil's `parserinfo.convertyear` for a year written without century. */
function convertYear(year: number, thisYear: number): number {
  if (year >= 100) return year;
  const shifted = year + Math.floor(thisYear / 100) * 100;
  if (shifted >= thisYear + 50) return shifted - 100;
  if (shifted < thisYear - 50) return shifted + 100;
  return shifted;
}

function isoOf({ year, month, day: d }: Day): string {
  const pad = (n: number, width: number) => String(n).padStart(width, "0");
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(d, 2)}`;
}

function isBlank(query: string, { start, end }: ArgSpan): boolean {
  for (let i = start; i < end; i += 1) {
    if (!/\s/.test(query[i] as string)) return false;
  }
  return true;
}

/** Every one-argument `parse_date()` call, with its argument's literal. */
function oneArgumentCalls(query: string) {
  return callSpans(query, "parse_date").flatMap(({ args }) => {
    const arg = args[0] as ArgSpan;
    // `parse_date()` is one empty span; the engine refuses it as written.
    if (args.length !== 1 || isBlank(query, arg)) return [];
    const literal = unwrappedStringLiteral(query, arg);
    return [
      {
        arg,
        literal:
          literal === undefined
            ? undefined
            : {
                start: literal.start,
                quoted: query.slice(literal.start, literal.end),
              },
      },
    ];
  });
}

/**
 * Stock compiles a call over a literal into its value, so a short-year
 * literal it reads as no date stops the query before any row: refused here
 * the same way, in stock's words.
 */
export function parseDateLiteralError(
  query: string,
  today: string,
): QueryResult | undefined {
  for (const { literal } of oneArgumentCalls(query)) {
    if (literal === undefined) continue;
    const text = literal.quoted.slice(1, -1);
    const reading = stockShortYearReading(text, today);
    if (reading === undefined) continue;
    const reason = stockDateRefusal(reading.year, reading.month, reading.day);
    if (reason === undefined) continue;
    const hint =
      "To read its fields in another order, name the format: parse_date('31/12/25', '%d/%m/%y').";
    return {
      columns: [],
      rows: [],
      errors: [
        {
          message: `PARSE_DATE: cannot parse '${text}': ${reason} (stock reads it as ${isoOf(reading)}). ${hint}`,
          code: null,
          phase: "query",
          hint,
          file: null,
          line: null,
          column: null,
          end_line: null,
          end_column: null,
          severity: "error",
        },
      ],
    };
  }
  return undefined;
}

type Edit = { start: number; end: number; text: string };

/**
 * `query` with every one-argument `parse_date()` read as stock reads a short
 * year, and the `finish` that words the refusal of a date the engine read
 * before the year 100.
 */
export function withStockParseDate(
  query: string,
  today: string,
): { query: string; finish: (result: QueryResult) => QueryResult } {
  const edits: Edit[] = [];
  for (const { arg, literal } of oneArgumentCalls(query)) {
    if (literal !== undefined) {
      const text = literal.quoted.slice(1, -1);
      if (ISO_DATE.test(text)) continue;
      const reading = stockShortYearReading(text, today);
      if (
        reading !== undefined &&
        stockDateRefusal(reading.year, reading.month, reading.day) === undefined
      ) {
        const quote = literal.quoted[0] as string;
        edits.push({
          start: literal.start,
          end: literal.start + literal.quoted.length,
          text: `${quote}${isoOf(reading)}${quote}`,
        });
        continue;
      }
    }
    edits.push(
      { start: arg.start, end: arg.start, text: GUARD_OPEN },
      { start: arg.end, end: arg.end, text: GUARD_CLOSE },
    );
  }
  if (edits.length === 0) return { query, finish: (result) => result };
  // Each edit is a literal's own span or a point at an argument's edge, so
  // no two overlap or meet, nested calls included.
  edits.sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    out += query.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return { query: out + query.slice(cursor), finish: wordBefore100 };
}

function wordBefore100(result: QueryResult): QueryResult {
  if (!result.errors.some((error) => error.message.includes(MARK))) {
    return result;
  }
  return {
    ...result,
    errors: result.errors.map((error) => ({
      ...error,
      message: error.message.replace(
        GUARD_ERROR,
        (_, read: string) =>
          `PARSE_DATE: a value reads as ${read}, a year before 100, as this engine reads a two-digit year (12/31/25) or a month and year (July 2026). A string literal written M/D/YY, Mon D YY, D Mon YY or Mon YYYY reads as stock does; for any other value, name the format: parse_date(x, '%m/%d/%y')`,
      ),
    })),
  };
}
