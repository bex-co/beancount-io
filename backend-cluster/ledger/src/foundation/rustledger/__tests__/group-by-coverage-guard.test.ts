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
    // Compound parenthesized expressions, constants, and aggregates still abstain (w31-routine/529).
    "SELECT account, (year) + (month), count(*) FROM postings GROUP BY account",
    "SELECT account, ((year) + (month)), count(*) FROM postings GROUP BY account",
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
    ["SELECT date, date AS date, sum(position) GROUP BY date", '"date"'],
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
  ])("leaves valid aliased query %p alone (w31-routine/591)", (query) => {
    for (const candidate of [query, normalizeBqlQueryForEngine(query)]) {
      expect(groupByCoverageError(candidate)).toBeUndefined();
    }
  });
});
