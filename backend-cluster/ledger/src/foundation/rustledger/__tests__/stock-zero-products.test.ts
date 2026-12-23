import { withStockZeroProducts } from "../stock-zero-products";

/**
 * w31-routine/654: stock's product of a zero carries the places of its
 * factors added up and its remainder the larger of the two, where the
 * engine's reads a bare `0`. The BQL oracle pins the answers against stock
 * beanquery (`scripts/bql-oracle/`, `source: w31-routine/654`); these pin the
 * text the engine runs.
 */
const N = "(number - number)";

describe("withStockZeroProducts", () => {
  it.each([
    // Literals count their places from the text.
    [
      "SELECT 0.000 * 2, 2 * 0.000, 0.00 * 1.5, 0 * 2.50, 1.0 * 0 * 5",
      "SELECT (0.000 * 2 + 0.000), (2 * 0.000 + 0.000), (0.00 * 1.5 + 0.000), (0 * 2.50 + 0.00), (1.0 * 0 * 5 + 0.0)",
    ],
    // A column reads its own places, whatever its signs.
    [
      "SELECT number * 2, -number * 2, number * -1, 2*number, number * 1.5",
      `SELECT (number * 2 + ${N}), (-number * 2 + ${N}), (number * -1 + ${N}), (2*number + ${N}), (number * 1.5 + ((number - number + 1) * 1.0 - 1))`,
    ],
    // Two values the text cannot count: a product of ones at their places.
    [
      "SELECT number * cost_number, number * number(price)",
      "SELECT (number * cost_number + ((number - number + 1) * (cost_number - cost_number + 1) - 1)), (number * number(price) + ((number - number + 1) * (number(price) - number(price) + 1) - 1))",
    ],
    // Aggregates of a decimal, inside and out, and an integer beside one.
    [
      "SELECT sum(number) * 2, sum(number * 2), count(*) * 1.5, year * number",
      `SELECT (sum(number) * 2 + (sum(number) - sum(number))), sum((number * 2 + ${N})), (count(*) * 1.5 + 0.0), (year * number + ${N})`,
    ],
    // A remainder carries the larger places of the two.
    [
      "SELECT 0.000 % 2, number % 2, 0.0 % 2.50, number % cost_number",
      `SELECT (0.000 % 2 + 0.000), (number % 2 + ${N}), (0.0 % 2.50 + 0.00), (number % cost_number + ((number - number) + (cost_number - cost_number)))`,
    ],
    // A product before a quotient gets its zero first; one after it reads
    // the quotient's places from the quotient.
    [
      "SELECT number * 2 / 3, number / 2 * 3, number * 2 % 3",
      `SELECT (number * 2 + ${N}) / 3, (number / 2 * 3 + ((number / 2) - (number / 2))), ((number * 2 + ${N}) % 3 + ${N})`,
    ],
    // The clauses a query answers or tests, but not a GROUP BY or ORDER BY
    // key, which is read by its value.
    [
      "SELECT number * 2 AS d WHERE number * 2 = 0 GROUP BY number * 2 HAVING sum(number) * 2 > 0 ORDER BY number * 2 DESC",
      `SELECT (number * 2 + ${N}) AS d WHERE (number * 2 + ${N}) = 0 GROUP BY number * 2 HAVING (sum(number) * 2 + (sum(number) - sum(number))) > 0 ORDER BY number * 2 DESC`,
    ],
    // Inside other expressions: a binary minus before, a CASE, a call, and
    // a round() as a factor, whose places the round gives.
    [
      "SELECT x - -number * 2, CASE WHEN x THEN number * 2 ELSE 0 END, str(number * 2), round(number, 2) * 0",
      `SELECT x - (-number * 2 + ${N}), CASE WHEN x THEN (number * 2 + ${N}) ELSE 0 END, str((number * 2 + ${N})), (round(number, 2) * 0 + (round(number, 2) - round(number, 2)))`,
    ],
    // A factor with a product inside reads the places of the rewritten one.
    [
      "SELECT abs(number * 2) * 3",
      `SELECT (abs((number * 2 + ${N})) * 3 + (abs((number * 2 + ${N})) - abs((number * 2 + ${N}))))`,
    ],
    // A subquery's column reads as its expression there, and a subquery's
    // own products are its own.
    [
      "SELECT n * 2, y * 2 FROM (SELECT number AS n, year AS y)",
      "SELECT (n * 2 + (n - n)), y * 2 FROM (SELECT number AS n, year AS y)",
    ],
    [
      "SELECT * FROM (SELECT number * 2 AS d) WHERE d > 0",
      `SELECT * FROM (SELECT (number * 2 + ${N}) AS d) WHERE d > 0`,
    ],
    // The postings tables, and a product of literals over any table.
    [
      "SELECT number * 2 FROM #postings",
      `SELECT (number * 2 + ${N}) FROM #postings`,
    ],
    ["SELECT 0.00 * 2 FROM #prices", "SELECT (0.00 * 2 + 0.00) FROM #prices"],
  ])("rewrites %s", (query, expected) => {
    expect(withStockZeroProducts(query)).toBe(expected);
  });

  it.each([
    // Integers, which carry no places.
    "SELECT year * 2, 2 * 3, count(*) * 2, year % 7, lineno * day, sum(year) * 2",
    // No product or remainder: the engine's quotient keeps stock's places.
    "SELECT number / 2, number + 1, number - number, count(*)",
    // Inside calls that drop the places, and in a GROUP BY key.
    "SELECT int(number * 2.5), round(number * 0, 2), ROUND(0.000 * 2), int (number % 2)",
    "SELECT sum(number) GROUP BY number * 2, account ORDER BY number * 2",
    // What this cannot type.
    "SELECT meta('x') * 2, entry.x * 2, number * (SELECT 2), units(position) * 2",
    "SELECT CASE WHEN x THEN 1 ELSE 2 END * 2.5, NULL * 2.5, 'a' * 2.5, nope * 2.5",
    "SELECT coalesce(number, 0) * 2, number * entry.meta, number * meta['x']",
    // The right operand of a chain read from its left stays with it.
    "SELECT CASE WHEN x THEN 1 ELSE 2 END / number * 2, meta('x') / -number * 2",
    // A window, a date, and more places than the engine holds.
    "SELECT number * 2 OVER (PARTITION BY account)",
    "SELECT 2026-01-01 * number, number * 2026-01-01",
    "SELECT 0.00000000000000000000000000001 * 2, 0.00000000000001 * 0.000000000000001",
    // Another table's columns, and a FROM filter, which reads entries.
    "SELECT number * 2 FROM #entries",
    "SELECT date FROM 1.5 * year > 1",
    // A wildcard, and a text the scan cannot read.
    "SELECT *, count(*) FROM #postings",
    "SELECT number * 2 WHERE payee = 'unterminated",
  ])("leaves %s as written", (query) => {
    expect(withStockZeroProducts(query)).toBe(query);
  });

  it("reads no further than eight signs before a factor", () => {
    expect(withStockZeroProducts(`SELECT number * ${"-".repeat(8)}2`)).toBe(
      `SELECT (number * ${"-".repeat(8)}2 + ${N})`,
    );
    const query = `SELECT number * ${"-".repeat(9)}2`;
    expect(withStockZeroProducts(query)).toBe(query);
  });

  it("reads a product nested deeper than it follows as written", () => {
    const depth = 70;
    const query = `SELECT ${"(".repeat(depth)}number * 2${")".repeat(depth)}`;
    expect(withStockZeroProducts(query)).toBe(query);
    const held = `SELECT ${"(".repeat(40)}number * 2${")".repeat(40)}`;
    expect(withStockZeroProducts(held)).toBe(
      `SELECT ${"(".repeat(40)}(number * 2 + ${N})${")".repeat(40)}`,
    );
  });

  it("leaves a text with more products than it rewrites as written", () => {
    const query = `SELECT 1${", number * 2".repeat(4097)}`;
    expect(withStockZeroProducts(query)).toBe(query);
    const held = `SELECT 1${", number * 2".repeat(4096)}`;
    expect(withStockZeroProducts(held)).not.toBe(held);
  });

  it("leaves a text whose rewrite would grow past the budget as written", () => {
    // Each quotient's places are copied with it.
    const query = `SELECT number${" / 2 * number".repeat(16)}`;
    expect(withStockZeroProducts(query)).toBe(query);
    const held = `SELECT number${" / 2 * number".repeat(4)}`;
    expect(withStockZeroProducts(held)).not.toBe(held);
  });
});
