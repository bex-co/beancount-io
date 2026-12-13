import { dateLiteralError } from "../date-literal-guard";

/**
 * w31-routine/196: stock beanquery refuses a date literal that is not a calendar day;
 * the engine reads it as `YYYY - MM - DD`. Every fire/skip case below was run
 * against stock beanquery 0.2.0; the live script pins the engine side.
 */
describe("dateLiteralError", () => {
  it.each([
    [
      "SELECT date, 2026-06-31 AS cutoff WHERE account = 'Assets:Cash' ORDER BY date LIMIT 1",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    [
      "SELECT count(*) AS n WHERE date <= 2026-06-31",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    [
      "SELECT count(*) AS n WHERE date < 2026-02-29",
      "2026-02-29",
      "day is out of range for month",
      "2026-02-28",
    ],
    [
      "SELECT count(*) AS n FROM OPEN ON 2026-02-29",
      "2026-02-29",
      "day is out of range for month",
      "2026-02-28",
    ],
    [
      "BALANCES FROM CLOSE ON 2026-04-31",
      "2026-04-31",
      "day is out of range for month",
      "2026-04-30",
    ],
    [
      "JOURNAL 'Assets:Cash' FROM CLOSE ON 2026-09-31",
      "2026-09-31",
      "day is out of range for month",
      "2026-09-30",
    ],
    [
      "PRINT FROM CLOSE ON 2026-09-31",
      "2026-09-31",
      "day is out of range for month",
      "2026-09-30",
    ],
    [
      "SELECT count(*) AS n WHERE date_diff(date, 2026-02-30) > 0",
      "2026-02-30",
      "day is out of range for month",
      "2026-02-28",
    ],
    [
      "SELECT 2026-13-01 AS x",
      "2026-13-01",
      "month must be in 1..12",
      "2026-12-01",
    ],
    [
      "SELECT 2026-00-01 AS x",
      "2026-00-01",
      "month must be in 1..12",
      "2026-01-01",
    ],
    [
      "SELECT 2026-02-00 AS x",
      "2026-02-00",
      "day is out of range for month",
      "2026-02-01",
    ],
    [
      "SELECT 0000-01-01 AS x",
      "0000-01-01",
      "year 0 is out of range",
      "0001-01-01",
    ],
    [
      "SELECT 2100-02-29 AS x",
      "2100-02-29",
      "day is out of range for month",
      "2100-02-28",
    ],
    // Stock's token rule: whatever follows the date shape, and any sign or
    // operator before it.
    [
      "SELECT 2026-06-310 AS x",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    [
      "SELECT -2026-06-31 AS x",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    [
      "SELECT 2026-06-30-2026-06-31 AS x",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    [
      "SELECT count(*) AS n WHERE date = 2026-06-31 AND narration = 'x'",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    [
      "select count(*) as n where (date>=2026-01-01 and date<=2026-11-31)",
      "2026-11-31",
      "day is out of range for month",
      "2026-11-30",
    ],
    // A string that ends before the date does not hide it.
    [
      "SELECT 1 WHERE narration = 'a\\' AND date < 2026-06-31",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    // w31-routine/540: comment delimiters, semicolons, or trailing backslashes inside strings do not hide dates.
    [
      "SELECT '/*', 2026-06-31, '*/' FROM postings LIMIT 1",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    [
      "SELECT '\\', 2026-06-31, 'x' FROM postings LIMIT 1",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    [
      "SELECT ';', 2026-06-31 FROM postings LIMIT 1",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
    [
      "SELECT /* don't */ 2026-06-31 FROM postings LIMIT 1",
      "2026-06-31",
      "day is out of range for month",
      "2026-06-30",
    ],
  ])("refuses %p", (query, literal, reason, example) => {
    const refused = dateLiteralError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.columns).toEqual([]);
    expect(refused?.errors).toEqual([
      expect.objectContaining({
        severity: "error",
        phase: "query",
        message: `invalid date literal ${literal}: ${reason}. Write dates as YYYY-MM-DD with a real month and day, for example ${example}.`,
        hint: `Write dates as YYYY-MM-DD with a real month and day, for example ${example}.`,
      }),
    ]);
  });

  it.each([
    "SELECT count(*) AS n WHERE date <= 2026-06-30",
    "SELECT count(*) AS n WHERE date < 2024-02-29",
    "SELECT count(*) AS n WHERE date < 2000-02-29",
    "SELECT count(*) AS n FROM OPEN ON 2026-02-28 CLOSE ON 2026-12-31",
    "SELECT 0001-01-01, 9999-12-31",
    // Inside a string, a comment, or after `;` it is not a date literal.
    "SELECT count(*) AS n WHERE narration = '2026-06-31'",
    'SELECT count(*) AS n WHERE narration = "2026-06-31"',
    "SELECT count(*) AS n WHERE narration ~ 'it''s 2026-02-30'",
    "SELECT date /* until 2026-06-31 */ LIMIT 1",
    "SELECT date LIMIT 1 ; until 2026-06-31",
    // Joined to a digit, a word or a point it is another token in stock.
    "SELECT 12026-06-31 AS x",
    "SELECT 1.2026-06-31 AS x",
    "SELECT a2026-06-31 AS x",
    "SELECT 2026-6-31 AS x",
    "SELECT 202-06-31 AS x",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    "SELECT \"/*\", '*/', '2026-06-31' FROM postings LIMIT 1",
    "SELECT '\\', '2026-06-31' FROM postings LIMIT 1",
    "SELECT '2026-06-31\\' FROM postings LIMIT 1",
    "SELECT /* don't */ '2026-06-31' FROM postings LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(dateLiteralError(query)).toBeUndefined();
  });
});
