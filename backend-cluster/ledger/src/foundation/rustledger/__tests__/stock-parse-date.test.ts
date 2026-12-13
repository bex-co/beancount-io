import type { QueryResult } from "@rustledger/wasm";
import {
  parseDateLiteralError,
  stockShortYearReading,
  withStockParseDate,
} from "../stock-parse-date";

/**
 * w31-routine/327: a one-argument `parse_date()` reads a short year as stock
 * beanquery 0.2.0 (`dateutil.parser.parse`) does. Every expected date below is
 * dateutil's answer on 2026-12-04, the day these were taken; the BQL oracle
 * (`scripts/bql-oracle/`, `source: w31-routine/327`) pins the live answers, and the
 * raw engine's own reading is checked by `verify:rustledger`.
 */
const TODAY = "2026-12-04";

const iso = (text: string, today = TODAY) => {
  const day = stockShortYearReading(text, today);
  if (day === undefined) return undefined;
  const pad = (n: number, width: number) => String(n).padStart(width, "0");
  return `${pad(day.year, 4)}-${pad(day.month, 2)}-${pad(day.day, 2)}`;
};

describe("stockShortYearReading", () => {
  it.each([
    // The repro: month first, and the century within 50 years of today.
    ["12/31/25", "2025-12-31"],
    ["4/7/26", "2026-04-07"],
    ["04-07-26", "2026-04-07"],
    ["1/2/3", "2003-01-02"],
    ["1/1/16", "2016-01-01"],
    ["12/31/15", "2015-12-31"],
    // The century turns 50 years from today: 75 is 2075, 76 is 1976.
    ["7/4/75", "2075-07-04"],
    ["7/4/76", "1976-07-04"],
    ["7/4/99", "1999-07-04"],
    ["12/31/0", "2000-12-31"],
    ["12/31/00", "2000-12-31"],
    // A first number that cannot be a month is the day, and past 31 the year.
    ["13/12/25", "2025-12-13"],
    ["26/07/04", "2004-07-26"],
    ["32/12/25", "2032-12-25"],
    ["99/12/31", "1999-12-31"],
    // Surrounding space, as dateutil ignores it.
    ["  4/7/26 ", "2026-04-07"],
    // A month name, in any case, with the day and a year below 100.
    ["Jul 4 26", "2026-07-04"],
    ["JULY 4 26", "2026-07-04"],
    ["jul4 26", "2026-07-04"],
    ["Jul 04  26", "2026-07-04"],
    ["Sept 4 26", "2026-09-04"],
    ["Jul 26 4", "2004-07-26"],
    ["Jul 32 4", "2032-07-04"],
    ["July 4 0026", "2026-07-04"],
    ["4 Jul 26", "2026-07-04"],
    ["4Jul26", "2026-07-04"],
    ["26 Jul 4", "2004-07-26"],
    ["32 Jul 26", "2032-07-26"],
    // A month and one number: past 100 the year as written, today's day.
    ["July 2026", "2026-07-04"],
    ["Dec 2025", "2025-12-04"],
    ["Jul 202", "0202-07-04"],
    ["Jul 099", "1999-07-04"],
    ["Jul 100", "0100-07-04"],
    ["Jul 031", "2026-07-31"],
  ])("reads %p as stock: %s", (text, expected) => {
    expect(iso(text)).toBe(expected);
  });

  it("puts the century and the missing day from the day it runs", () => {
    // dateutil's window moves with the year: in 2051, 0 is 2100.
    expect(iso("1/1/0", "2051-06-01")).toBe("2100-01-01");
    expect(iso("1/1/1", "2051-06-01")).toBe("2001-01-01");
    expect(iso("1/1/76", "2027-01-01")).toBe("2076-01-01");
    // Today's day, clamped to the month's last.
    expect(iso("Feb 2024", "2026-12-31")).toBe("2024-02-29");
    expect(iso("Feb 2025", "2026-12-31")).toBe("2025-02-28");
    expect(iso("April 2026", "2026-12-31")).toBe("2026-04-30");
  });

  it.each([
    // No date: the reading is checked by the caller, in stock's words.
    ["31/4/26", "2026-04-31"],
    ["2/29/25", "2025-02-29"],
    ["0/2/3", "2003-00-02"],
    ["13/13/25", "2025-13-13"],
    ["July 20266", "20266-07-04"],
  ])("reads %p even when it is no date (%s)", (text, expected) => {
    expect(iso(text)).toBe(expected);
  });

  it.each([
    // The engine reads these as stock already, or refuses them.
    "2025-12-31",
    "12/31/2025",
    "Jul 4 2026",
    "4 July 2026",
    "12/31/025",
    "20260704",
    "13/01/2026",
    // Not a month name, mixed separators, inner spaces, a dotted form.
    "Foo 4 26",
    "Mon 4 26",
    "12/31-25",
    "12/ 31/ 25",
    "12.31.25",
    // A year against the month fails dateutil's day check.
    "32Jul26",
    "",
  ])("leaves %p to the engine", (text) => {
    expect(stockShortYearReading(text, TODAY)).toBeUndefined();
  });
});

const GUARD = (arg: string) =>
  `subst('^00', '~before-100~00', str(parse_date(${arg})))`;

describe("withStockParseDate", () => {
  it.each([
    // A short-year literal runs as stock's date, in its own quotes.
    [
      "SELECT parse_date('12/31/25') AS a, PARSE_DATE( \"4 Jul 26\" ) WHERE date >= parse_date('1/1/16')",
      "SELECT parse_date('2025-12-31') AS a, PARSE_DATE( \"2026-07-04\" ) WHERE date >= parse_date('2016-01-01')",
    ],
    [
      "SELECT parse_date('July 2026') AS e",
      "SELECT parse_date('2026-07-04') AS e",
    ],
    // Any other argument runs inside the guard, a column or a literal.
    [
      "SELECT parse_date(narration) AS d",
      `SELECT parse_date(${GUARD("narration")}) AS d`,
    ],
    [
      "SELECT parse_date( meta('due') ) AS d",
      `SELECT parse_date(${GUARD(" meta('due') ")}) AS d`,
    ],
    [
      "SELECT parse_date('12/ 31/ 25')",
      `SELECT parse_date(${GUARD("'12/ 31/ 25'")})`,
    ],
    [
      "SELECT parse_date('07/04/2026')",
      `SELECT parse_date(${GUARD("'07/04/2026'")})`,
    ],
    // Nested calls each read as stock, inner and outer.
    [
      "SELECT parse_date(str(parse_date(narration)))",
      `SELECT parse_date(${GUARD(`str(parse_date(${GUARD("narration")}))`)})`,
    ],
    [
      "SELECT date_diff(parse_date('1/2/3'), parse_date(payee)) AS n",
      `SELECT date_diff(parse_date('2003-01-02'), parse_date(${GUARD("payee")})) AS n`,
    ],
    // Parenthesized short-year literals and non-literal controls (w31-routine/543).
    [
      "SELECT parse_date(('12/31/25')) AS a, parse_date((('12/31/25'))) AS b",
      "SELECT parse_date(('2025-12-31')) AS a, parse_date((('2025-12-31'))) AS b",
    ],
    [
      "SELECT PARSE_DATE(( \"4 Jul 26\" )) AS a, parse_date(('July 2026')) AS e",
      "SELECT PARSE_DATE(( \"2026-07-04\" )) AS a, parse_date(('2026-07-04')) AS e",
    ],
    [
      "SELECT parse_date(str(parse_date(('12/31/25'))))",
      `SELECT parse_date(${GUARD("str(parse_date(('2025-12-31')))")})`,
    ],
    [
      "SELECT parse_date(('12/31/') + ('25'))",
      `SELECT parse_date(${GUARD("('12/31/') + ('25')")})`,
    ],
    [
      "SELECT parse_date((narration)) AS d",
      `SELECT parse_date(${GUARD("(narration)")}) AS d`,
    ],
  ])("rewrites %p", (query, expected) => {
    expect(withStockParseDate(query, TODAY).query).toBe(expected);
  });

  it.each([
    // The engine and stock read an ISO literal alike; no per-row guard.
    "SELECT parse_date('2016-01-01') AS d",
    "SELECT parse_date(('2016-01-01')) AS d",
    "SELECT parse_date((('2016-01-01'))) AS d",
    // The two-argument form reads as stock already.
    "SELECT parse_date('12/31/25', '%m/%d/%y') AS d",
    "SELECT parse_date(('12/31/25'), '%m/%d/%y') AS d",
    "SELECT parse_date(narration, '%d/%m/%y') AS d",
    // A name in a string, or one that is part of another word.
    "SELECT narration WHERE narration ~ 'parse_date(x)'",
    "SELECT my_parse_date('12/31/25'), t.parse_date('12/31/25')",
    "SELECT parse_date() AS d",
  ])("leaves %p as written", (query) => {
    const { query: out, finish } = withStockParseDate(query, TODAY);
    expect(out).toBe(query);
    const result = { columns: [], rows: [], errors: [] };
    expect(finish(result)).toBe(result);
  });

  const error = (message: string) =>
    ({ message, severity: "error" }) as QueryResult["errors"][number];

  it("words the engine's refusal of a year before 100", () => {
    const { finish } = withStockParseDate(
      "SELECT parse_date(narration)",
      TODAY,
    );
    const result = finish({
      columns: [],
      rows: [],
      errors: [
        error(
          "Query execution error: type error: PARSE_DATE: cannot parse '~before-100~0025-12-31' (one-arg parse_date covers ISO/numeric/month-name formats)",
        ),
      ],
    });
    expect(result.errors[0]?.message).toBe(
      "Query execution error: type error: PARSE_DATE: a value reads as 0025-12-31, a year before 100, as this engine reads a two-digit year (12/31/25) or a month and year (July 2026). A string literal written M/D/YY, Mon D YY, D Mon YY or Mon YYYY reads as stock does; for any other value, name the format: parse_date(x, '%m/%d/%y')",
    );
    expect(result.errors[0]?.message).not.toContain("~before-100~");
  });

  it("keeps the engine's own refusal of a value it cannot read", () => {
    const { finish } = withStockParseDate(
      "SELECT parse_date(narration)",
      TODAY,
    );
    const refusal = {
      columns: [],
      rows: [],
      errors: [
        error(
          "Query execution error: type error: PARSE_DATE: cannot parse 'opening balances' (one-arg parse_date covers ISO/numeric/month-name formats)",
        ),
      ],
    };
    expect(finish(refusal)).toBe(refusal);
  });
});

describe("parseDateLiteralError", () => {
  it.each([
    ["31/4/26", "day is out of range for month", "2026-04-31"],
    ["2/29/25", "day is out of range for month", "2025-02-29"],
    ["0/2/3", "month must be in 1..12", "2003-00-02"],
    ["July 20266", "year 20266 is out of range", "20266-07-04"],
  ])(
    "refuses %p, which stock reads as no date, before any row",
    (text, reason, read) => {
      const result = parseDateLiteralError(
        `SELECT date WHERE false AND date > parse_date('${text}')`,
        TODAY,
      );
      expect(result?.rows).toEqual([]);
      expect(result?.errors).toHaveLength(1);
      expect(result?.errors[0]?.severity).toBe("error");
      expect(result?.errors[0]?.message).toBe(
        `PARSE_DATE: cannot parse '${text}': ${reason} (stock reads it as ${read}). To read its fields in another order, name the format: parse_date('31/12/25', '%d/%m/%y').`,
      );
    },
  );

  it.each([
    [
      "SELECT parse_date(('31/4/26'))",
      "31/4/26",
      "day is out of range for month",
      "2026-04-31",
    ],
    [
      "SELECT parse_date((('31/4/26')))",
      "31/4/26",
      "day is out of range for month",
      "2026-04-31",
    ],
    [
      'SELECT parse_date(( "2/29/25" ))',
      "2/29/25",
      "day is out of range for month",
      "2025-02-29",
    ],
  ])(
    "refuses parenthesized invalid short-year literal %p (w31-routine/543)",
    (query, text, reason, read) => {
      const result = parseDateLiteralError(query, TODAY);
      expect(result?.rows).toEqual([]);
      expect(result?.errors).toHaveLength(1);
      expect(result?.errors[0]?.severity).toBe("error");
      expect(result?.errors[0]?.message).toBe(
        `PARSE_DATE: cannot parse '${text}': ${reason} (stock reads it as ${read}). To read its fields in another order, name the format: parse_date('31/12/25', '%d/%m/%y').`,
      );
    },
  );

  it.each([
    "SELECT parse_date('2/29/24')",
    "SELECT parse_date('12/31/25')",
    "SELECT parse_date(('12/31/25'))",
    "SELECT parse_date((('12/31/25')))",
    // Not stock's short-year shapes: the engine answers or refuses them.
    "SELECT parse_date('13/13/2025')",
    "SELECT parse_date('garbage')",
    // Compound / non-literal parenthesized forms abstain.
    "SELECT parse_date(('31/4/') + ('26'))",
    "SELECT parse_date((('31/4/') + ('26')))",
    "SELECT parse_date((narration))",
    "SELECT parse_date(())",
    // A column, or the two-argument form.
    "SELECT parse_date(narration)",
    "SELECT parse_date('31/4/26', '%d/%m/%y')",
    "SELECT parse_date(('31/4/26'), '%d/%m/%y')",
  ])("lets %p run", (query) => {
    expect(parseDateLiteralError(query, TODAY)).toBeUndefined();
  });
});
