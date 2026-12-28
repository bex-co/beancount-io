import {
  classifyOperand,
  mixedComparisonError,
} from "../mixed-comparison-guard";

/** w23-routine/132: the engine answers mixed-type equality without coercing. */
describe("mixedComparisonError", () => {
  it.each([
    'SELECT date WHERE "year" = 2024',
    'SELECT date FROM postings WHERE "number" > 100 AND "year" = 2024',
    'SELECT "date" = 2024-01-15 AS e FROM postings LIMIT 1',
  ])(
    "reads a quoted column name as the column, as stock and 0.25 do (w6/m14): %s",
    (query) => {
      expect(mixedComparisonError(query)).toBeUndefined();
    },
  );

  it.each([
    "SELECT date WHERE 'year' = 2024",
    'SELECT date WHERE "YEAR" = 2024',
    'SELECT date WHERE "hello" = 2024',
    "SELECT date WHERE payee = '\"year\"' AND year = '2024'",
  ])("still refuses a string compared to a number: %s", (query) => {
    expect(mixedComparisonError(query)?.errors[0]?.message).toMatch(
      /^Mixed-type comparison \((?:str compared to number|number compared to str)/u,
    );
  });

  it.each([
    "SELECT payee FROM postings WHERE date = '2026-01-01'",
    "SELECT count(*) FROM postings WHERE date != '2026-01-01'",
    "SELECT '2026-01-01' = date AS e FROM postings LIMIT 1",
    "SELECT count(*) FROM postings WHERE number = '3000'",
    "SELECT count(*) FROM postings WHERE cost_number = '1.5'",
    "select count(*) from postings where date = '2026-01-01'",
    "SELECT 1 = '1' AS e FROM postings LIMIT 1",
    "SELECT year(date) = '2024' AS e FROM postings LIMIT 1",
    "SELECT flag = 1 AS e FROM postings LIMIT 1",
    "SELECT true = 1 AS e FROM postings LIMIT 1",
    "SELECT payee FROM postings WHERE date = 2024-1-1",
    "SELECT sum(number) = 'x' AS e FROM postings LIMIT 1",
    "SELECT NOT (date = '2026-01-01') AS e FROM postings LIMIT 1",
    "SELECT weight = 'x' AS e FROM postings LIMIT 1",
    "SELECT tags = 1 AS e FROM postings LIMIT 1",
    // w31-routine/530: parenthesized boolean predicate groups classify as bool
    // after their inner comparisons are checked.
    "SELECT account FROM postings WHERE (1 = 1) = 'true'",
    "SELECT account FROM postings WHERE (1 = 1) != 'true'",
    "SELECT account FROM postings WHERE 'true' = (1 = 1)",
    "SELECT account FROM postings WHERE (1 < 2) = 'true'",
    "SELECT account FROM postings WHERE (NOT true) = 'false'",
    "SELECT account FROM postings WHERE (date = '2026-08-28') = true",
    "SELECT account FROM postings WHERE ((1 = 1)) = 'true'",
    "SELECT account FROM postings WHERE (date IN (2026-08-28)) = 'true'",
    "SELECT account FROM postings WHERE (payee ~ 'NET') = 'true'",
    "SELECT account FROM postings WHERE (payee IS NULL) = 'false'",
    "SELECT account FROM postings WHERE ((((date)))) = '2026-08-28'",
    "SELECT account FROM postings WHERE str(date = '2026-08-28') = 'true'",
    // w31-routine/535: units, convert, account_balance, abs, neg, weekday, startswith, endswith.
    "SELECT units(position) = 'x' FROM postings LIMIT 2",
    "SELECT units(position) = 1 FROM postings LIMIT 2",
    "SELECT convert(position, 'USD') = 1 FROM postings LIMIT 2",
    "SELECT account_balance = 1 FROM postings LIMIT 2",
    "SELECT abs(number) = '100' FROM postings LIMIT 2",
    "SELECT abs(year) = '2026' FROM postings LIMIT 2",
    "SELECT neg(number) = '100' FROM postings LIMIT 2",
    "SELECT neg(units(position)) = 'x' FROM postings LIMIT 2",
    "SELECT neg(units(position)) = 1 FROM postings LIMIT 2",
    "SELECT neg(abs(number)) = '-100' FROM postings LIMIT 2",
    "SELECT weekday(date) = 3 FROM postings LIMIT 2",
    "SELECT weekday(date) != 3 FROM postings LIMIT 2",
    "SELECT startswith(account, 'Assets') = 'true' FROM postings LIMIT 2",
    "SELECT startswith(account, 'Assets') != 'true' FROM postings LIMIT 2",
    "SELECT endswith(account, 'Checking') = 'true' FROM postings LIMIT 2",
    "SELECT endswith(account, 'Checking') != 'true' FROM postings LIMIT 2",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not bypass the guard.
    "SELECT '/*', 1 = '1', '*/' FROM postings LIMIT 1",
    "SELECT '\\', 1 = '1', 'x' FROM postings LIMIT 1",
    "SELECT 'a\\' = 1 FROM postings LIMIT 1",
    "SELECT /* don't */ 1 = '1' FROM postings LIMIT 1",
    // w31-routine/612: same-scope AS <name> never shadows base columns in
    // SELECT, FROM, WHERE, compound GROUP BY / ORDER BY, or HAVING calls, nor
    // function calls anywhere, nor unrelated scopes / identity aliases.
    "SELECT 1 AS date FROM postings WHERE date = '2026-01-01'",
    "SELECT 'a' AS date FROM postings WHERE date = 'x'",
    "SELECT 1 AS DATE FROM postings WHERE date = '2026-01-01'",
    "SELECT 1 AS \"date\" FROM postings WHERE date = '2026-01-01'",
    "SELECT 1 AS date, date = '2026-01-01' FROM postings LIMIT 1",
    "SELECT 1 AS date FROM date = '2026-01-01'",
    "SELECT 'a' AS neg FROM postings WHERE neg(number) = '100'",
    "SELECT 1 AS year FROM postings WHERE year(date) = '2026'",
    "SELECT 1 AS date, count(*) FROM postings GROUP BY date HAVING max(date) = '2026-01-01'",
    "SELECT 'x' AS date, count(*) FROM postings GROUP BY date = 'x'",
    "SELECT 'x' AS date, account FROM postings ORDER BY date = 'x'",
    "SELECT date AS date, count(*) FROM postings GROUP BY date HAVING date = '2026-01-01'",
    "SELECT 1 AS date, date AS date, count(*) FROM postings GROUP BY date HAVING date = '2026-01-01'",
    "SELECT 1 AS date FROM (SELECT date FROM postings WHERE date = '2026-01-01')",
    "SELECT account FROM postings WHERE date = '2026-01-01' AND 1 IN (SELECT 1 AS date FROM postings)",
    "SELECT * FROM (SELECT date AS date FROM postings) WHERE date = '2026-01-01'",
    "SELECT * FROM (SELECT (date) AS date FROM postings) WHERE date = '2026-01-01'",
    "SELECT * FROM (SELECT 1 AS date, date FROM postings) WHERE date = '2026-01-01'",
    "SELECT * FROM (SELECT 1 AS date, * FROM postings) WHERE date = '2026-01-01'",
    "SELECT 1 AS date FROM (SELECT date FROM postings) WHERE date = '2026-01-01'",
    "SELECT 'a' AS date, count(*) FROM postings GROUP BY date HAVING p.date = 'a'",
  ])("refuses %p", (query) => {
    const refused = mixedComparisonError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("Mixed-type comparison"),
    });
  });

  it.each([
    "SELECT count(*) FROM postings WHERE date IN ('2026-01-01')",
    "SELECT count(*) FROM postings WHERE number IN ('3000')",
    "SELECT count(*) FROM postings WHERE date NOT IN ('2026-01-01', '2026-01-02')",
    "SELECT count(*) FROM postings WHERE 2024-01-15 IN (payee)",
    // w31-routine/530: parenthesized IN / NOT IN operands and elements.
    "SELECT account FROM postings WHERE (date) IN ('2026-08-28')",
    "SELECT account FROM postings WHERE (date) NOT IN ('2026-08-28')",
    "SELECT account FROM postings WHERE ((date)) IN ('2026-08-28')",
    "SELECT account FROM postings WHERE ((((date)))) NOT IN (('2026-08-28'))",
    "SELECT account FROM postings WHERE date IN (('2026-08-28'))",
    "SELECT account FROM postings WHERE date IN (NULL, ('2026-08-28'))",
    "SELECT account FROM postings WHERE date IN (lower('2026-08-28'))",
    "SELECT account FROM postings WHERE (year) IN ('2026')",
    "SELECT account FROM postings WHERE (year) NOT IN ('2026')",
    "SELECT account FROM postings WHERE -(year) IN ('2026')",
    "SELECT account FROM postings WHERE (year(date)) IN ('2026')",
    "SELECT account FROM postings WHERE (date IN ('2026-08-28')) = true",
    // w31-routine/535: IN / NOT IN with abs, neg, composite, weekday, and bool predicates.
    "SELECT account FROM postings WHERE abs(number) IN ('100')",
    "SELECT account FROM postings WHERE neg(number) NOT IN ('100')",
    "SELECT account FROM postings WHERE number IN (units(position))",
    "SELECT account FROM postings WHERE number IN (convert(position, 'USD'))",
    "SELECT account FROM postings WHERE date IN (account_balance)",
    "SELECT account FROM postings WHERE number IN (neg(units(position)))",
    "SELECT account FROM postings WHERE number IN (weekday(date))",
    "SELECT account FROM postings WHERE number IN (startswith(account, 'Assets'))",
    "SELECT account FROM postings WHERE number IN (endswith(account, 'Checking'))",
    // w31-routine/612: same-scope AS date does not shadow IN lists in WHERE or HAVING calls.
    "SELECT 'a' AS date FROM postings WHERE (date) IN ('2026-08-28')",
    "SELECT 1 AS date FROM postings WHERE date IN ('2026-01-01')",
    "SELECT 1 AS date, count(*) FROM postings GROUP BY date HAVING max(date) IN ('2026-01-01')",
  ])("refuses %p", (query) => {
    expect(mixedComparisonError(query)?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("IN compares"),
    });
  });

  it.each([
    "SELECT payee FROM postings WHERE date = 2026-01-01",
    "SELECT payee FROM postings WHERE date = date('2026-01-01')",
    "SELECT count(*) FROM postings WHERE number = 3000",
    "SELECT count(*) FROM postings WHERE number = 3000.00",
    "SELECT * FROM postings WHERE payee = 'x' LIMIT 1",
    "SELECT * FROM postings WHERE payee != '' LIMIT 1",
    "SELECT length(payee) = 3 AS e FROM postings LIMIT 1",
    "SELECT year(date) = 2024 AS e FROM postings LIMIT 1",
    "SELECT count(*) = 2 AS e FROM postings LIMIT 1",
    "SELECT 1 = 1 AS e FROM postings LIMIT 1",
    // NULL comparisons belong to the NULL-note family.
    "SELECT count(*) FROM postings WHERE date = NULL",
    "SELECT count(*) FROM postings WHERE payee != NULL",
    "SELECT count(*) FROM postings WHERE (1 = 1) = NULL",
    // Same-composite-type defers to the composite guard.
    "SELECT tags = tags AS e FROM postings LIMIT 1",
    "SELECT weight = weight AS e FROM postings LIMIT 1",
    // w31-routine/612: scoped AS aliases retype only in subquery outer queries
    // and post-SELECT alias positions (GROUP BY / HAVING / ORDER BY / PIVOT BY).
    "SELECT account AS date FROM postings ORDER BY date",
    "SELECT * FROM (SELECT 1 AS date FROM postings) WHERE date = 1",
    "SELECT * FROM (SELECT 1 AS date) WHERE date = 1",
    "SELECT * FROM (SELECT 'a' AS date FROM postings) WHERE date = 'x'",
    "SELECT * FROM (SELECT 'a' AS date FROM postings) WHERE (date) IN ('2026-08-28')",
    'SELECT * FROM (SELECT 1 AS "date" FROM postings) WHERE date = 1',
    "SELECT * FROM (SELECT * FROM (SELECT 1 AS date FROM postings)) WHERE date = 1",
    "SELECT * FROM (SELECT date FROM (SELECT 1 AS date FROM postings)) WHERE date = 1",
    "SELECT * FROM (SELECT *, 1 AS date FROM postings) WHERE date = 1",
    "SELECT * FROM (SELECT date, 1 AS date FROM postings) WHERE date = 1",
    "SELECT 'a' AS date, count(*) FROM postings GROUP BY date HAVING date = 'x'",
    "SELECT 'a' AS date, count(*) FROM postings GROUP BY date HAVING (date) = 'x'",
    "SELECT 'a' AS date, count(*) FROM postings GROUP BY date HAVING (date) IN ('2026-08-28')",
    "SELECT 'a' AS date, count(*) FROM postings GROUP BY date HAVING NOT (date = 'b')",
    "SELECT 1 AS DATE, count(*) FROM postings GROUP BY date HAVING date = 1",
    'SELECT 1 AS "date", count(*) FROM postings GROUP BY date HAVING date = 1',
    "SELECT 1 AS date, date, count(*) FROM postings GROUP BY date HAVING date = 1",
    "SELECT date AS date, 1 AS date, count(*) FROM postings GROUP BY date HAVING date = 1",
    "SELECT 1 AS date FROM postings WHERE date = 2026-01-01",
    "SELECT 'x' AS date FROM (SELECT 1 AS date FROM postings) WHERE date = 1",
    // IN lists stock answers leniently (or correctly) stay untouched.
    "SELECT count(*) FROM postings WHERE payee IN ('a', 'b')",
    "SELECT count(*) FROM postings WHERE payee IN ('a', 1)",
    "SELECT count(*) FROM postings WHERE payee IN (1, 2)",
    "SELECT count(*) FROM postings WHERE (payee) IN (1, 2)",
    "SELECT count(*) FROM postings WHERE number IN (3000, 3000.00)",
    "SELECT count(*) FROM postings WHERE date IN (date('2024-01-15'))",
    "SELECT count(*) FROM postings WHERE date IN (NULL, date('2024-01-15'))",
    // w31-routine/530: valid parenthesized same-typed IN and bool comparisons.
    "SELECT account FROM postings WHERE (date) IN (2026-08-28)",
    "SELECT account FROM postings WHERE date IN ((2026-08-28))",
    "SELECT account FROM postings WHERE (date) IN (date('2026-08-28'))",
    "SELECT account FROM postings WHERE date IN (SELECT date FROM postings)",
    "SELECT account FROM postings WHERE date + 1 IN (2026-08-29)",
    "SELECT account FROM postings WHERE (date + 1) IN (2026-08-29)",
    "SELECT account FROM postings WHERE (1 = 1) IN ('true', 'false')",
    // Inequalities are already strict; LIKE is out of scope.
    "SELECT count(*) FROM postings WHERE date > '2026-01-01'",
    "SELECT count(*) FROM postings WHERE payee LIKE 'x%'",
    // Unknown shapes abstain (engine is loud or correct on each).
    "SELECT meta('x') = 1 AS e FROM postings LIMIT 1",
    "SELECT (payee = 'x') = (narration = 'y') AS e FROM postings LIMIT 1",
    // A parenthesized predicate is a bool operand, not a stripped group (w23-routine/193).
    "SELECT (1 < 2) = TRUE AS e FROM postings LIMIT 1",
    "SELECT (1 = 1) != FALSE AS e FROM postings LIMIT 1",
    "SELECT (payee = 'NETFLIX') = TRUE AS e FROM postings LIMIT 1",
    "SELECT (date IN (2026-08-28)) = TRUE AS e FROM postings LIMIT 1",
    "SELECT (number > 5 AND number < 9) = FALSE AS e FROM postings LIMIT 1",
    "SELECT TRUE = (1 < 2) AS e FROM postings LIMIT 1",
    "SELECT count(*) FROM postings WHERE (date > 2026-01-01) != TRUE",
    "SELECT nosuchcol = 'x' AS e FROM postings LIMIT 1",
    "SELECT __mc_date__ = 'x' AS e FROM postings LIMIT 1",
    "SELECT __mc_composite__ = 'x' AS e FROM postings LIMIT 1",
    // w31-routine/535: valid same-typed controls and non-numeric neg abstentions.
    "SELECT abs(number) = 100 FROM postings LIMIT 2",
    "SELECT neg(number) = -100 FROM postings LIMIT 2",
    "SELECT weekday(date) = 'Thu' FROM postings LIMIT 2",
    "SELECT startswith(account, 'Assets') = TRUE FROM postings LIMIT 2",
    "SELECT endswith(account, 'Checking') = FALSE FROM postings LIMIT 2",
    "SELECT units(position) IS NOT NULL FROM postings LIMIT 2",
    "SELECT number(units(position)) = 100 FROM postings LIMIT 2",
    "SELECT units(position) = units(position) FROM postings LIMIT 2",
    "SELECT account_balance = account_balance FROM postings LIMIT 2",
    "SELECT neg(date) = 2026-01-01 FROM postings LIMIT 2",
    "SELECT neg('x') = 1 FROM postings LIMIT 2",
    "SELECT neg(1, 2) = '1' FROM postings LIMIT 2",
    "SELECT * FROM postings LIMIT 1",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    "SELECT \"/*\", '*/', \"1 = '1'\" FROM postings LIMIT 1",
    "SELECT '\\', \"1 = '1'\" FROM postings LIMIT 1",
    "SELECT '1 = 2026-01-01\\' FROM postings LIMIT 1",
    "SELECT /* don't */ \"1 = '1'\" FROM postings LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(mixedComparisonError(query)).toBeUndefined();
  });

  it("still refuses a real mixed comparison beside a parenthesized predicate", () => {
    expect(
      mixedComparisonError(
        "SELECT count(*) FROM postings WHERE (number > 5) AND date = 3000",
      )?.errors[0]?.message,
    ).toContain("date compared to number");
  });

  it("reports the exact bool-vs-str and inner mismatch reasons (w31-routine/530)", () => {
    expect(
      mixedComparisonError(
        "SELECT account FROM postings WHERE (1 = 1) = 'true'",
      )?.errors[0]?.message,
    ).toContain("bool compared to str with =");
    expect(
      mixedComparisonError(
        "SELECT account FROM postings WHERE (1 = 1) != 'true'",
      )?.errors[0]?.message,
    ).toContain("bool compared to str with !=");
    expect(
      mixedComparisonError(
        "SELECT account FROM postings WHERE 'true' = (1 = 1)",
      )?.errors[0]?.message,
    ).toContain("str compared to bool with =");
    expect(
      mixedComparisonError(
        "SELECT account FROM postings WHERE (date = '2026-08-28') = true",
      )?.errors[0]?.message,
    ).toContain("date compared to str with =");
  });

  it("reports exact mismatch classes for units, convert, account_balance, abs, neg, weekday, startswith, endswith (w31-routine/535)", () => {
    const cases: Array<[string, string]> = [
      [
        "SELECT units(position) = 'x' FROM postings LIMIT 2",
        "composite compared to str with =",
      ],
      [
        "SELECT units(position) = 1 FROM postings LIMIT 2",
        "composite compared to number with =",
      ],
      [
        "SELECT convert(position, 'USD') = 1 FROM postings LIMIT 2",
        "composite compared to number with =",
      ],
      [
        "SELECT account_balance = 1 FROM postings LIMIT 2",
        "composite compared to number with =",
      ],
      [
        "SELECT abs(number) = '100' FROM postings LIMIT 2",
        "number compared to str with =",
      ],
      [
        "SELECT account FROM postings WHERE abs(number) IN ('100')",
        "IN compares number to str values",
      ],
      [
        "SELECT neg(number) = '100' FROM postings LIMIT 2",
        "number compared to str with =",
      ],
      [
        "SELECT account FROM postings WHERE neg(number) NOT IN ('100')",
        "IN compares number to str values",
      ],
      [
        "SELECT neg(units(position)) = 'x' FROM postings LIMIT 2",
        "composite compared to str with =",
      ],
      [
        "SELECT weekday(date) = 3 FROM postings LIMIT 2",
        "str compared to number with =",
      ],
      [
        "SELECT weekday(date) != 3 FROM postings LIMIT 2",
        "str compared to number with !=",
      ],
      [
        "SELECT startswith(account, 'Assets') = 'true' FROM postings LIMIT 2",
        "bool compared to str with =",
      ],
      [
        "SELECT endswith(account, 'Checking') = 'true' FROM postings LIMIT 2",
        "bool compared to str with =",
      ],
    ];
    for (const [query, expected] of cases) {
      expect(mixedComparisonError(query)?.errors[0]?.message).toContain(
        expected,
      );
    }
  });

  it("classifies the added functions and columns directly in classifyOperand (w31-routine/535)", () => {
    const none = new Set<string>();
    expect(classifyOperand("account_balance", none)).toBe("composite");
    expect(classifyOperand("units(position)", none)).toBe("composite");
    expect(classifyOperand("convert(position, 'USD')", none)).toBe("composite");
    expect(classifyOperand("abs(number)", none)).toBe("number");
    expect(classifyOperand("neg(number)", none)).toBe("number");
    expect(classifyOperand("neg(units(position))", none)).toBe("composite");
    expect(classifyOperand("neg(date)", none)).toBe("unknown");
    expect(classifyOperand("neg(1, 2)", none)).toBe("unknown");
    expect(classifyOperand("weekday(date)", none)).toBe("str");
    expect(classifyOperand("startswith(account, 'Assets')", none)).toBe("bool");
    expect(classifyOperand("endswith(account, 'Checking')", none)).toBe("bool");
  });
});
