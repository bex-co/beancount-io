import type { QueryResult } from "@rustledger/wasm";
import {
  MAX_NESTED,
  refusesNegation,
  withStockNegation,
} from "../stock-null-negation";

/**
 * w31-routine/651: the engine refuses a unary minus of NULL, which stock
 * reads as NULL, and its `neg()` reads NULL as NULL. The BQL oracle pins the
 * answers against stock beanquery (`scripts/bql-oracle/`, `source:
 * w31-routine/651`); these pin the text a refused query runs again with.
 */
describe("withStockNegation", () => {
  it.each([
    [
      "SELECT date, account, -cost_number AS n ORDER BY date, account",
      "SELECT date, account, neg(cost_number) AS n ORDER BY date, account",
    ],
    ["SELECT -number(price) AS n", "SELECT neg(number(price)) AS n"],
    ["SELECT -(cost_number * 2) AS n", "SELECT neg((cost_number * 2)) AS n"],
    [
      "SELECT date WHERE -cost_number < 0",
      "SELECT date WHERE neg(cost_number) < 0",
    ],
    [
      "SELECT account, sum(-cost_number) GROUP BY account",
      "SELECT account, sum(neg(cost_number)) GROUP BY account",
    ],
    // A minus binds before `*`, `/` and `%`, so the call closes after the
    // operand; a sign after an operator or another sign is a sign too.
    ["SELECT -cost_number * 2", "SELECT neg(cost_number) * 2"],
    ["SELECT --cost_number", "SELECT neg(neg(cost_number))"],
    ["SELECT - - cost_number", "SELECT neg( neg( cost_number))"],
    ["SELECT 2 - -cost_number", "SELECT 2 - neg(cost_number)"],
    ["SELECT 2--cost_number", "SELECT 2-neg(cost_number)"],
    ["SELECT 2*-cost_number", "SELECT 2*neg(cost_number)"],
    ["SELECT (-cost_number)", "SELECT (neg(cost_number))"],
    [
      "SELECT -sum(number), -count(*)",
      "SELECT neg(sum(number)), neg(count(*))",
    ],
    ["SELECT -abs(-cost_number)", "SELECT neg(abs(neg(cost_number)))"],
    ["SELECT -entry.x", "SELECT neg(entry.x)"],
    // Every clause: a clause keyword or a logical operator comes before it.
    [
      "SELECT DISTINCT -cost_number AS n ORDER BY -n",
      "SELECT DISTINCT neg(cost_number) AS n ORDER BY neg(n)",
    ],
    [
      "SELECT account GROUP BY account HAVING -max(cost_number) < 0 AND -min(cost_number) < 0 OR NOT -sum(cost_number) > 0",
      "SELECT account GROUP BY account HAVING neg(max(cost_number)) < 0 AND neg(min(cost_number)) < 0 OR NOT neg(sum(cost_number)) > 0",
    ],
    [
      "SELECT x GROUP BY -cost_number PIVOT BY -year, account",
      "SELECT x GROUP BY neg(cost_number) PIVOT BY neg(year), account",
    ],
    [
      "SELECT date FROM -year < -2025 WHERE cost_number BETWEEN -cost_number AND 1",
      "SELECT date FROM neg(year) < -2025 WHERE cost_number BETWEEN neg(cost_number) AND 1",
    ],
    ["BALANCES WHERE -cost_number < 0", "BALANCES WHERE neg(cost_number) < 0"],
    [
      "SELECT -c FROM (SELECT -cost_number AS c) WHERE -c IN (-c)",
      "SELECT neg(c) FROM (SELECT neg(cost_number) AS c) WHERE neg(c) IN (neg(c))",
    ],
    ["select -Cost_Number", "select neg(Cost_Number)"],
  ])("%s", (query, expected) => {
    expect(withStockNegation(query)).toBe(expected);
  });

  it.each([
    // Literals read no NULL, and a subtraction is not a sign.
    "SELECT -1, -1.5, - 2, -.5, -'a', -\"cost_number\", -NULL, -TRUE, -false",
    "SELECT cost_number - number, year-1, count(*) - 1, (number) - number",
    "SELECT date WHERE date > 2026-01-01 - 1",
    "SELECT 1e-5",
    "SELECT 'a - -b' AS s, \"-x\" AS t",
    // A keyword after the sign, a `+` sign, and an operand this cannot place.
    "SELECT -SELECT, -NOT x, -CASE WHEN x THEN 1 END, -+number",
    "SELECT -(SELECT number)",
    "SELECT -x[0], -f(x)(y), -(x).y, -x.(y)",
    "SELECT -number(price",
    "SELECT -",
    // A keyword read as a name: an alias, a field, or a BY without its clause.
    "SELECT number AS by - number",
    "SELECT x.from - number, #where - number",
    "SELECT by - number",
    "SELECT x distinct - number",
    // An unclosed string leaves the text to the engine.
    "SELECT -cost_number, 'unclosed",
  ])("leaves %s as written", (query) => {
    expect(withStockNegation(query)).toBe(query);
  });

  it(`rewrites at most ${MAX_NESTED} signs in a row from one sign`, () => {
    const run = (signs: number) =>
      withStockNegation(`SELECT ${"-".repeat(signs)}cost_number`);
    expect(run(MAX_NESTED)).toBe(
      `SELECT ${"neg(".repeat(MAX_NESTED)}cost_number${")".repeat(MAX_NESTED)}`,
    );
    expect(run(MAX_NESTED + 2)).toBe(
      `SELECT --${"neg(".repeat(MAX_NESTED)}cost_number${")".repeat(MAX_NESTED)}`,
    );
  });

  it("leaves a text with too many signs to rewrite as written", () => {
    const query = `SELECT 1${", -cost_number".repeat(5000)}`;
    expect(withStockNegation(query)).toBe(query);
    const fits = `SELECT 1${", -cost_number".repeat(4000)}`;
    expect(withStockNegation(fits)).toBe(
      `SELECT 1${", neg(cost_number)".repeat(4000)}`,
    );
  });
});

describe("refusesNegation", () => {
  const result = (message: string, severity = "error"): QueryResult =>
    ({
      columns: [],
      rows: [],
      errors: [{ message, severity }],
    }) as unknown as QueryResult;

  it.each([
    "Query execution error: type error: negation requires numeric value",
    "Query execution error: type error: Cannot negate non-numeric value",
    "type error: cannot negate non-numeric value",
  ])("reads %s as the engine's refusal of a minus", (message) => {
    expect(refusesNegation(result(message))).toBe(true);
  });

  it.each([
    "Query execution error: type error: NEG expects a number, amount, position or inventory",
    "type error: cannot negate non-boolean value",
    "Query execution error: column 'n' not found",
  ])("reads %s as another refusal", (message) => {
    expect(refusesNegation(result(message))).toBe(false);
  });

  it("reads a warning as no refusal", () => {
    expect(
      refusesNegation(result("negation requires numeric value", "warning")),
    ).toBe(false);
  });
});
