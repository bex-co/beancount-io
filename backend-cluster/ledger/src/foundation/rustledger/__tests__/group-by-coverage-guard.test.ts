import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { groupByCoverageError } from "../group-by-coverage-guard";

/** w23-routine/131: the engine reports first-row values for bare grouped columns. */
describe("groupByCoverageError", () => {
  it.each([
    "SELECT account, date, count(*) FROM postings GROUP BY account",
    "SELECT payee, count(*) FROM postings GROUP BY account",
    "SELECT payee, narration, count(*) FROM postings GROUP BY payee",
    "select account, date, count(*) from postings group by account",
    "SELECT t.account, t.date, count(*) FROM postings t GROUP BY t.account",
    "SELECT account AS a, date AS d, count(*) FROM postings GROUP BY a",
    "SELECT date, count(*) FROM postings GROUP BY 2",
    "SELECT account, date FROM postings GROUP BY account",
    "SELECT date FROM postings GROUP BY account",
    "SELECT account, date, count(*) FROM postings GROUP BY account HAVING count(*) > 1",
    "SELECT account, date, count(*) FROM postings WHERE payee = 'x' GROUP BY account",
    "SELECT account, date, count(*) GROUP BY account",
    // Subqueries with inner parens or nested GROUP BY (w31-routine/529).
    "SELECT account, date, count(*) FROM (SELECT account, lower(payee) AS p, date FROM postings) GROUP BY account",
    "SELECT account, date, count(*) FROM (SELECT account, date FROM postings WHERE (year = 2026)) GROUP BY account",
    "SELECT account, date, count(*) FROM (SELECT account, date FROM postings GROUP BY account, date) GROUP BY account",
    "SELECT account, n FROM (SELECT account, date, count(*) AS n FROM postings GROUP BY account)",
    "SELECT * FROM (SELECT account, date, count(*) FROM postings GROUP BY account)",
    "SELECT account, count(*) FROM (SELECT account, date FROM (SELECT account, date FROM postings GROUP BY account, date) GROUP BY account) GROUP BY account",
    // Parenthesized bare SELECT columns and non-ordinal parenthesized numerals (w31-routine/529).
    "SELECT account, (date), count(*) FROM postings GROUP BY account",
    "SELECT account, ((date)) AS d, count(*) FROM postings GROUP BY account",
    "SELECT DISTINCT (account), (date), count(*) FROM postings GROUP BY account",
    "SELECT t.account, (t.date), count(*) FROM postings t GROUP BY (t.account)",
    "SELECT account, date, count(*) FROM postings GROUP BY 1, (2)",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not bypass the guard.
    "SELECT '/*', account, sum(number), '*/' FROM postings GROUP BY year",
    "SELECT '\\', account, sum(number), 'x' FROM postings GROUP BY year",
    "SELECT /* don't */ account, sum(number) FROM postings GROUP BY year",
  ])("refuses %p", (query) => {
    const refused = groupByCoverageError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("first("),
    });
  });

  it.each([
    [
      "SELECT account, date, count(*) FROM (SELECT account, lower(payee) AS p, date FROM postings) GROUP BY account",
      '"date"',
    ],
    [
      "SELECT account, date, count(*) FROM (SELECT account, date FROM postings WHERE (year = 2026)) GROUP BY account",
      '"date"',
    ],
    [
      "SELECT account, date, count(*) FROM (SELECT account, date FROM postings GROUP BY account, date) GROUP BY account",
      '"date"',
    ],
    [
      "SELECT account, n FROM (SELECT account, date, count(*) AS n FROM postings GROUP BY account)",
      '"date"',
    ],
    [
      "SELECT account, (date), count(*) FROM postings GROUP BY account",
      '"date"',
    ],
    [
      "SELECT account, ((date)) AS d, count(*) FROM postings GROUP BY account",
      '"date"',
    ],
    ["SELECT account, count(*) FROM postings GROUP BY (1)", '"account"'],
    [
      "SELECT t.account, (t.date), count(*) FROM postings t GROUP BY (t.account)",
      '"t.date"',
    ],
  ])("names the uncovered column for %p", (query, column) => {
    const refused = groupByCoverageError(query);
    expect(refused?.errors[0]?.message).toContain(
      `Bare column ${column} is not grouped`,
    );
  });

  it("names every uncovered column", () => {
    const refused = groupByCoverageError(
      "SELECT account, date, payee, count(*) FROM postings GROUP BY account",
    );
    expect(refused?.errors[0]?.message).toContain('"date", "payee"');
    // Two columns read plural (w23-routine/189).
    expect(refused?.errors[0]?.message).toContain("columns");
    expect(refused?.errors[0]?.message).toContain("are not grouped");
  });

  it("keeps refusing a truly uncovered column after a function key", () => {
    const refused = groupByCoverageError(
      "SELECT month(date), narration, payee, count(*) GROUP BY month(date), narration",
    );
    expect(refused?.errors[0]?.message).toContain('Bare column "payee" is not');
  });

  it.each([
    "SELECT account, count(*) FROM postings GROUP BY account",
    "SELECT account, date, count(*) FROM postings GROUP BY account, date",
    "SELECT count(*) FROM postings GROUP BY account",
    "SELECT account AS a, count(*) FROM postings GROUP BY a",
    "SELECT account AS a, count(*) FROM postings GROUP BY account",
    "SELECT date, count(*) FROM postings GROUP BY 1",
    "SELECT account, date, count(*) FROM postings GROUP BY 1, 2",
    // Constants are harmless; the engine answers them correctly.
    "SELECT 1, count(*) FROM postings GROUP BY account",
    "SELECT 'x', count(*) FROM postings GROUP BY account",
    // Expressions abstain (deterministic, benign).
    "SELECT length(account), count(*) FROM postings GROUP BY account",
    "SELECT number + 1, count(*) FROM postings GROUP BY number + 1",
    "SELECT first(date), count(*) FROM postings GROUP BY account",
    "SELECT account, sum(position) AS total WHERE account ~ 'Expenses' GROUP BY account",
    // ORDER BY is unchecked; HAVING must name selected groups anyway.
    "SELECT account, count(*) FROM postings GROUP BY account ORDER BY date",
    "SELECT account, count(*) FROM postings GROUP BY account HAVING count(*) > 1",
    // The words inside a string literal or comment are not the clause.
    "SELECT account, count(*) FROM postings WHERE narration = 'GROUP BY date' GROUP BY account",
    "/* GROUP BY date */ SELECT account, count(*) FROM postings GROUP BY account",
    // Outer ungrouped query over a valid grouped subquery.
    "SELECT date FROM (SELECT account, count(*) FROM postings GROUP BY account)",
    // Parenthesized GROUP BY keys and SELECT columns when covered (w31-routine/529).
    "SELECT account, date, count(*) FROM postings GROUP BY account, (date)",
    "SELECT account, (date), count(*) FROM postings GROUP BY account, (date)",
    "SELECT account, (date), count(*) FROM postings GROUP BY account, ((date))",
    "SELECT account, (date) AS d, count(*) FROM postings GROUP BY account, d",
    // Parenthesized `(date)` resolves to the column `date` in rustledger 0.24.0
    // (never to an alias like `(d)` — tested below under w31-routine/591).
    "SELECT account, ((date)) AS d, count(*) FROM postings GROUP BY account, (date)",
    "SELECT account, (date), count(*) FROM postings GROUP BY 1, 2",
    "SELECT t.account, (t.date), count(*) FROM postings t GROUP BY (t.account), (t.date)",
    "SELECT account, count(*) FROM postings GROUP BY account;",
    // Parenthesized constants and aggregates still abstain (w31-routine/529).
    "SELECT account, (1), ('x'), (NULL), (TRUE), (FALSE), count(*) FROM postings GROUP BY account",
    "SELECT account, (first(date)), (count(*)) FROM postings GROUP BY account",
    // Both scopes covered across nested grouped subqueries.
    "SELECT account, count(*) FROM (SELECT account, date FROM postings GROUP BY account, date) GROUP BY account",
    // PIVOT BY is not part of the GROUP BY key list (w23-routine/189).
    "SELECT account, date, sum(position) GROUP BY account, date PIVOT BY date, account LIMIT 1",
    "SELECT payee AS p, flag AS f, COUNT(*) GROUP BY p, f PIVOT BY f, p",
    // A function key's parens belong to the key, not the end of the list.
    "SELECT month(date), narration, COUNT(*) GROUP BY month(date), narration LIMIT 1",
    "SELECT year(date), upper(payee), narration, COUNT(*) GROUP BY year(date), upper(payee), narration",
    "SELECT month(date), narration, payee, COUNT(*) GROUP BY month(date), narration, payee",
    // No grouping at all.
    "SELECT account, date FROM postings",
    "SELECT account, month(date) FROM postings",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    "SELECT \"/*\", '*/', 'account' FROM postings GROUP BY year",
    "SELECT '\\', 'account' FROM postings GROUP BY year",
    "SELECT 'account\\' FROM postings GROUP BY year",
    "SELECT /* don't */ 'account' FROM postings GROUP BY year",
  ])("leaves %p alone", (query) => {
    expect(groupByCoverageError(query)).toBeUndefined();
  });

  /**
   * w31-routine/544: clause-keyword aliases (`AS "from"`, `AS "select"`,
   * `AS where`, `AS limit`, etc.) must not split or truncate SELECT scopes.
   */
  it.each([
    'SELECT account AS "from", date, count(*) GROUP BY account',
    "SELECT account AS from, date, count(*) GROUP BY account",
    'SELECT date, account AS "select", count(*) GROUP BY account',
    "SELECT date, account AS select, count(*) GROUP BY account",
    "SELECT account AS where, date, count(*) GROUP BY account",
    'SELECT account AS "where", date, count(*) GROUP BY account',
    'SELECT account AS "limit", date, count(*) GROUP BY account',
    "SELECT account AS from, date, count(*) GROUP BY from",
    "SELECT account AS group, date, count(*) GROUP BY group",
    "SELECT account AS limit, date, count(*) GROUP BY limit LIMIT 1",
    'SELECT date, count(*) FROM (SELECT account AS "from", date, count(*) GROUP BY account) GROUP BY date',
  ])(
    "refuses uncovered date past keyword alias in %p (w31-routine/544)",
    (query) => {
      for (const candidate of [query, normalizeBqlQueryForEngine(query)]) {
        const refused = groupByCoverageError(candidate);
        expect(refused?.rows).toEqual([]);
        expect(refused?.errors[0]?.message).toContain(
          'Bare column "date" is not grouped',
        );
      }
    },
  );

  it.each([
    'SELECT account AS "from", count(*) GROUP BY from',
    "SELECT account AS from, count(*) GROUP BY from",
    'SELECT account AS "select", count(*) GROUP BY select',
    'SELECT account AS "where", count(*) GROUP BY where ORDER BY where',
    'SELECT account AS "limit", count(*) GROUP BY limit LIMIT 1',
    "SELECT account AS from, date AS where, count(*) GROUP BY from, where",
  ])(
    "leaves covered keyword-aliased query %p alone (w31-routine/544)",
    (query) => {
      expect(
        groupByCoverageError(normalizeBqlQueryForEngine(query)),
      ).toBeUndefined();
    },
  );

  /**
   * w31-routine/591: an explicit `AS` alias shadows a bare column of the same
   * name for unparenthesized single-identifier `GROUP BY` keys, duplicate
   * aliases resolve to the last declaring item, and parenthesized `(name)` or
   * dotted `table.col` keys bind to the underlying column rather than an alias.
   */
  it.each([
    ["SELECT date, account AS date, sum(position) GROUP BY date", '"date"'],
    ["SELECT account AS date, date, sum(position) GROUP BY date", '"date"'],
    [
      "SELECT account, date AS account, sum(position) GROUP BY account",
      '"account"',
    ],
    ["SELECT date, year(date) AS date, sum(position) GROUP BY date", '"date"'],
    ["SELECT date, 1 AS date, sum(position) GROUP BY date", '"date"'],
    ["SELECT date, count(*) AS date, sum(position) GROUP BY date", '"date"'],
    [
      "SELECT date, upper(account) AS date, sum(position) GROUP BY date",
      '"date"',
    ],
    ['SELECT date, account AS "date", sum(position) GROUP BY date', '"date"'],
    ["SELECT date, account AS DATE, sum(position) GROUP BY date", '"date"'],
    ["SELECT date AS d, account AS d, sum(position) GROUP BY d", '"date"'],
    ["SELECT account AS d, date AS d, sum(position) GROUP BY d", '"account"'],
    ["SELECT date AS d, year(date) AS d, sum(position) GROUP BY d", '"date"'],
    [
      "SELECT date AS d, account AS d, sum(position) GROUP BY d, account",
      '"date"',
    ],
    ["SELECT date AS d, account AS d, sum(position) GROUP BY 2, d", '"date"'],
    [
      "SELECT date AS date, account AS date, sum(position) GROUP BY date",
      '"date"',
    ],
    [
      "SELECT account AS date, date AS date, sum(position) GROUP BY date",
      '"account"',
    ],
    [
      "SELECT date AS d, account AS date, sum(position) GROUP BY date",
      '"date"',
    ],
    [
      "SELECT date AS d, account AS date, sum(position) GROUP BY d",
      '"account"',
    ],
    [
      "SELECT date, account AS date, sum(position) GROUP BY date, account",
      '"date"',
    ],
    [
      "SELECT account AS date, date, sum(position) GROUP BY date, account",
      '"date"',
    ],
    ["SELECT date, account AS date, sum(position) GROUP BY 2, date", '"date"'],
    [
      "SELECT date AS account, account AS date, sum(position) GROUP BY date",
      '"date"',
    ],
    [
      "SELECT entry.date, account AS date, sum(position) GROUP BY date",
      '"entry.date"',
    ],
    [
      "SELECT entry.date, account AS date, sum(position) GROUP BY entry.date",
      '"account"',
    ],
    [
      "SELECT date, account AS date, sum(position) GROUP BY (date)",
      '"account"',
    ],
    [
      "SELECT date, account AS date, sum(position) GROUP BY (date), 1",
      '"account"',
    ],
    [
      "SELECT date AS d, count(*) FROM (SELECT account AS d, date) GROUP BY (d)",
      '"date"',
    ],
    [
      "SELECT date, account AS date, sum(position) FROM (SELECT date, account, position FROM postings) GROUP BY date",
      '"date"',
    ],
    [
      "SELECT date, total FROM (SELECT date, account AS date, sum(position) AS total FROM postings GROUP BY date)",
      '"date"',
    ],
  ])(
    "refuses uncovered column shadowed by AS alias in %p (w31-routine/591)",
    (query, column) => {
      for (const candidate of [query, normalizeBqlQueryForEngine(query)]) {
        const refused = groupByCoverageError(candidate);
        expect(refused?.rows).toEqual([]);
        expect(refused?.errors[0]?.message).toContain(
          `Bare column ${column} is not grouped`,
        );
      }
    },
  );

  it.each([
    "SELECT date AS date, sum(position) GROUP BY date",
    "SELECT account AS acct, sum(position) GROUP BY acct",
    "SELECT date, account AS date, sum(position) GROUP BY 1, 2",
    "SELECT date, account AS date, sum(position) GROUP BY 1, date",
    "SELECT date AS d, account AS date, sum(position) GROUP BY d, date",
    "SELECT date AS account, account AS date, sum(position) GROUP BY date, account",
    "SELECT date AS d, account AS d, sum(position) GROUP BY 1, 2",
    "SELECT date AS d, account AS d, sum(position) GROUP BY date, account",
    "SELECT date AS d, account AS d, sum(position) GROUP BY 1, d",
    "SELECT date AS d, account AS d, sum(position) GROUP BY d, date",
    "SELECT entry.date, account AS date, sum(position) GROUP BY date, entry.date",
    "SELECT date, account AS date, sum(position) GROUP BY (date), account",
    "SELECT date, account AS date, sum(position) GROUP BY date, (date)",
    "SELECT date AS d, count(*) FROM (SELECT account AS d, date) GROUP BY d",
    "SELECT date, account AS date",
    // The alias names `date` itself, so the key groups the column too
    // (w31-routine/632): the engine reads one date per group.
    "SELECT date, date AS date, sum(position) GROUP BY date",
  ])("leaves valid aliased query %p alone (w31-routine/591)", (query) => {
    for (const candidate of [query, normalizeBqlQueryForEngine(query)]) {
      expect(groupByCoverageError(candidate)).toBeUndefined();
    }
  });

  /**
   * w31-routine/632: a target that wraps a non-grouped column in a function,
   * an operator, or beside an aggregate is read on the group's first row as
   * the bare column is, and stock refuses each of them.
   */
  it.each([
    // The note's table, on the public example ledger.
    [
      "SELECT year(date) AS y, month(date), count(*) GROUP BY y ORDER BY y LIMIT 3",
      '"month(date)"',
      '"date"',
      "first(month(date))",
    ],
    [
      "SELECT account, year(date) AS y, count(*) AS n GROUP BY account ORDER BY account LIMIT 3",
      '"year(date)"',
      '"date"',
      "first(year(date))",
    ],
    [
      "SELECT account, number * 1 AS amt, count(*) GROUP BY account ORDER BY amt DESC LIMIT 3",
      '"number * 1"',
      '"number"',
      "first(number * 1)",
    ],
    [
      "SELECT account, -number AS neg, count(*) GROUP BY account",
      '"-number"',
      '"number"',
      "first(-number)",
    ],
    [
      "SELECT account, str(date) AS d, count(*) GROUP BY account",
      '"str(date)"',
      '"date"',
      "first(str(date))",
    ],
    [
      "SELECT payee, upper(narration) AS what, sum(position) GROUP BY payee",
      '"upper(narration)"',
      '"narration"',
      "first(upper(narration))",
    ],
    // Beside an aggregate only the column can take first().
    [
      "SELECT account, sum(number) + number AS mixed GROUP BY account",
      '"sum(number) + number"',
      '"number"',
      "sum(number) + first(number)",
    ],
    [
      "SELECT account, value(sum(position), date) GROUP BY account",
      '"value(sum(position), date)"',
      '"date"',
      "value(sum(position), first(date))",
    ],
    // The synthetic ledger's reads.
    [
      "SELECT account, month(date) AS m, sum(number) GROUP BY account",
      '"month(date)"',
      '"date"',
      "first(month(date))",
    ],
    [
      "SELECT account, abs(number), count(*) GROUP BY account",
      '"abs(number)"',
      '"number"',
      "first(abs(number))",
    ],
    [
      "SELECT account, date_add(date, 0), count(*) GROUP BY account",
      '"date_add(date, 0)"',
      '"date"',
      "first(date_add(date, 0))",
    ],
    // Operators, dotted names and grouping parentheses.
    [
      "SELECT account, (year) + (month), count(*) FROM postings GROUP BY account",
      '"(year) + (month)"',
      '"year", "month"',
      "first((year) + (month))",
    ],
    [
      "SELECT account, ((year) + (month)), count(*) FROM postings GROUP BY account",
      '"((year) + (month))"',
      '"year", "month"',
      "first((year) + (month))",
    ],
    [
      "SELECT account, NOT (number > 0), count(*) GROUP BY account",
      '"NOT (number > 0)"',
      '"number"',
      "first(NOT (number > 0))",
    ],
    [
      "SELECT account, 'Food' IN tags, count(*) GROUP BY account",
      "\"'Food' IN tags\"",
      '"tags"',
      "first('Food' IN tags)",
    ],
    [
      "SELECT t.account, month(t.date), count(*) FROM postings t GROUP BY t.account",
      '"month(t.date)"',
      '"t.date"',
      "first(month(t.date))",
    ],
    // A function of one key does not group another column.
    [
      "SELECT year(date), month(date), count(*) GROUP BY year(date)",
      '"month(date)"',
      '"date"',
      "first(month(date))",
    ],
    [
      "SELECT year(date) AS y, month(date), count(*) GROUP BY 1",
      '"month(date)"',
      '"date"',
      "first(month(date))",
    ],
    // An alias never shadows a column inside a target (w31-routine/591).
    [
      "SELECT account AS date, month(date), count(*) GROUP BY date",
      '"month(date)"',
      '"date"',
      "first(month(date))",
    ],
    [
      "SELECT date AS account, length(account), count(*) GROUP BY account",
      '"length(account)"',
      '"account"',
      "first(length(account))",
    ],
    // Each scope on its own (w31-routine/529).
    [
      "SELECT account, n FROM (SELECT account, month(date) AS m, count(*) AS n FROM postings GROUP BY account)",
      '"month(date)"',
      '"date"',
      "first(month(date))",
    ],
  ])("refuses %p (w31-routine/632)", (query, target, columns, pick) => {
    for (const candidate of [query, normalizeBqlQueryForEngine(query)]) {
      const refused = groupByCoverageError(candidate);
      expect(refused?.rows).toEqual([]);
      const error = refused?.errors[0];
      expect(error?.severity).toBe("error");
      expect(error?.message).toContain(`Target ${target} reads column`);
      expect(error?.message).toContain(` ${columns}, which `);
      expect(error?.message).toContain(
        `name the pick explicitly with ${pick}.`,
      );
    }
  });

  it("names every uncovered target and the columns they read (w31-routine/632)", () => {
    const refused = groupByCoverageError(
      "SELECT account, date, month(date), abs(number), count(*) GROUP BY account",
    );
    expect(refused?.errors[0]?.message).toBe(
      'Targets "date", "month(date)", "abs(number)" read columns "date", "number", which are not grouped and not aggregated: this query engine would silently report each group\'s first-row value. Add "date", "month(date)", "abs(number)" to GROUP BY, aggregate them, or name the pick explicitly with first(date), first(month(date)), first(abs(number)).',
    );
    expect(refused?.errors[0]?.hint).toBe(
      'Group by "date", "month(date)", "abs(number)", aggregate them, or wrap them in first().',
    );
  });

  it("names a target as written, block comments aside (w31-routine/632)", () => {
    const refused = groupByCoverageError(
      "SELECT account, MONTH( /* m */ date ) AS m, count(*) GROUP BY account",
    );
    expect(refused?.errors[0]?.message).toContain(
      'Target "MONTH(   date )" reads column "date"',
    );
  });

  it.each([
    // A function of a grouped column (w23-routine/022), however it is grouped.
    "SELECT account, length(account), count(*) GROUP BY account",
    "SELECT account, length(account) AS len, count(*) GROUP BY 1",
    "SELECT account AS a, length(account), count(*) GROUP BY a",
    "SELECT t.account, length(account), count(*) FROM postings t GROUP BY t.account",
    "SELECT account, length(t.account), count(*) FROM postings t GROUP BY account",
    "SELECT entry.date, month(entry.date), count(*) GROUP BY entry.date",
    "SELECT date AS d, month(date), count(*) GROUP BY d",
    "SELECT date, month(date), count(*) GROUP BY 1",
    "SELECT account, month(date), count(*) GROUP BY account, (date)",
    // An expression key, or an expression a key names, and calls of it.
    "SELECT year(date), month(date), count(*) GROUP BY year(date), month(date)",
    "SELECT YEAR(date), count(*) GROUP BY year( date )",
    "SELECT year(date) AS y, month(date) AS m, count(*) GROUP BY y, m",
    "SELECT year(date) AS y, month(date) AS m, count(*) GROUP BY 1, 2",
    "SELECT year(date) + 1, count(*) GROUP BY year(date)",
    "SELECT (year(date)) + 1, count(*) GROUP BY (year(date))",
    "SELECT year(date) AS y, str(year(date)), count(*) GROUP BY y",
    "SELECT year(date) * 100 + month(date) AS ym, count(*) GROUP BY year(date), month(date)",
    "SELECT abs(number) AS a, count(*) GROUP BY abs(number)",
    "SELECT (number + 1) * 2, count(*) GROUP BY number + 1",
    // Aggregates of anything, alone or beside grouped columns.
    "SELECT account, min(year(date)) AS lo, max(year(date)) AS hi, count(*) GROUP BY account",
    "SELECT account, first(year(date)) AS y, count(*) GROUP BY account",
    "SELECT year(date) AS y, first(month(date)) AS m, count(*) GROUP BY y",
    "SELECT account, month(first(date)), count(*) GROUP BY account",
    "SELECT account, sum(number) + first(number) AS s GROUP BY account",
    "SELECT account, length(account) + count(*) GROUP BY account",
    "SELECT account, units(sum(position)), avg(number), last(date) GROUP BY account",
    "SELECT account, convert(sum(position), 'USD', 2026-01-01) GROUP BY account",
    "SELECT account, only('USD', sum(position)) GROUP BY account",
    // Constants and calls of constants.
    "SELECT account, today(), upper('x'), 1 + 2, NOT TRUE, count(*) GROUP BY account",
    "SELECT account, 'Food' IN ('Food', 'Rent'), count(*) GROUP BY account",
    // A window abstains: the engine refuses it beside GROUP BY.
    "SELECT account, row_number() OVER (PARTITION BY account ORDER BY date) GROUP BY account",
    // An unbalanced target abstains: the engine reports the syntax.
    "SELECT account, month(date, count(*) GROUP BY account",
  ])("leaves %p alone (w31-routine/632)", (query) => {
    for (const candidate of [query, normalizeBqlQueryForEngine(query)]) {
      expect(groupByCoverageError(candidate)).toBeUndefined();
    }
  });
});
