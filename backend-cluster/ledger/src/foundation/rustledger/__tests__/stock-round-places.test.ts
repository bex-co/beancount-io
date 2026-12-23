import { withStockRoundPlaces } from "../stock-round-places";

/**
 * w31-routine/653: stock's `round(x, n)` of a decimal carries `n` places,
 * the engine's keeps a value with fewer as it is. The BQL oracle pins the
 * answers against stock beanquery (`scripts/bql-oracle/`, `source:
 * w31-routine/653`); these pin the text the engine runs.
 */
const Z = "0.0000000000000000000000000000 + ";

describe("withStockRoundPlaces", () => {
  it.each([
    [
      "SELECT round(number, 2), round(12.5, 2), ROUND ( cost_number , 3 )",
      `SELECT round(${Z}number, 2), round(${Z}12.5, 2), ROUND ( ${Z}cost_number , 3 )`,
    ],
    // Every clause a row's value is computed in.
    [
      "SELECT round(number, 2) AS r WHERE round(number, 2) = 12.5 GROUP BY round(number, 2) HAVING round(sum(number), 2) > 0 ORDER BY round(number, 3)",
      `SELECT round(${Z}number, 2) AS r WHERE round(${Z}number, 2) = 12.5 GROUP BY round(${Z}number, 2) HAVING round(${Z}sum(number), 2) > 0 ORDER BY round(${Z}number, 3)`,
    ],
    // A decimal computed from numbers, and the calls stock types Decimal.
    [
      "SELECT round(number * 2, 3), round(-number + year, 3), round(4 / 2, 2), round(year % 7 * 1.5, 2)",
      `SELECT round(${Z}number * 2, 3), round(${Z}-number + year, 3), round(${Z}4 / 2, 2), round(${Z}year % 7 * 1.5, 2)`,
    ],
    [
      "SELECT round(number(weight), 3), round(decimal(meta('x')), 2), round(safediv(1.0, 4), 3), round(getprice('A', 'B'), 3)",
      `SELECT round(${Z}number(weight), 3), round(${Z}decimal(meta('x')), 2), round(${Z}safediv(1.0, 4), 3), round(${Z}getprice('A', 'B'), 3)`,
    ],
    // Calls and aggregates of a decimal, and a round of a round.
    [
      "SELECT round(abs(number), 2), round(neg(cost_number), 2), round(round(number, 1), 3), round(coalesce(cost_number, number), 2)",
      `SELECT round(${Z}abs(number), 2), round(${Z}neg(cost_number), 2), round(${Z}round(${Z}number, 1), 3), round(${Z}coalesce(cost_number, number), 2)`,
    ],
    [
      "SELECT first(round(number, 3)), round(max(number), 2), round(sum(number) / count(*), 3), round(count(*) / 2, 2)",
      `SELECT first(round(${Z}number, 3)), round(${Z}max(number), 2), round(${Z}sum(number) / count(*), 3), round(${Z}count(*) / 2, 2)`,
    ],
    // A computed count of places, and the literals from 1 to 28.
    [
      "SELECT round(number, int(3 - 1)), round(number, length(payee)), round(number, (1)), round(number, 28)",
      `SELECT round(${Z}number, int(3 - 1)), round(${Z}number, length(payee)), round(${Z}number, (1)), round(${Z}number, 28)`,
    ],
    // The postings tables, and other tables' decimal calls.
    [
      "SELECT round(number, 2) FROM #postings WHERE round(number, 2) > 1",
      `SELECT round(${Z}number, 2) FROM #postings WHERE round(${Z}number, 2) > 1`,
    ],
    [
      "SELECT round(number(amount), 3) FROM #prices",
      `SELECT round(${Z}number(amount), 3) FROM #prices`,
    ],
    // A subquery's column reads as the expression it is given there.
    [
      "SELECT round(n, 2), round(y, 2) FROM (SELECT number AS n, year AS y)",
      `SELECT round(${Z}n, 2), round(y, 2) FROM (SELECT number AS n, year AS y)`,
    ],
    [
      "SELECT round(s, 2) FROM (SELECT * FROM (SELECT account, sum(number) AS s GROUP BY account))",
      `SELECT round(${Z}s, 2) FROM (SELECT * FROM (SELECT account, sum(number) AS s GROUP BY account))`,
    ],
    [
      "SELECT * FROM (SELECT round(number, 2) AS r)",
      `SELECT * FROM (SELECT round(${Z}number, 2) AS r)`,
    ],
  ])("rewrites %s", (query, expected) => {
    expect(withStockRoundPlaces(query)).toBe(expected);
  });

  it.each([
    // Integers, which stock rounds to themselves.
    "SELECT round(year, 2), round(4, 2), round(-day, 1), round(lineno % 3, 2)",
    "SELECT round(year + 1, 2), round(sum(year), 2), round(count(*), 2), round(int(number), 2)",
    // No places to give, or more than stock holds.
    "SELECT round(number), round(number, 0), round(number, 29), round(number, 2, 3)",
    // A decimal count of places, which both refuse.
    "SELECT round(number, number), round(number, 1.5), round(number, cost_number - 1)",
    // What this cannot type.
    "SELECT round(meta('x'), 2), round(entry.number, 2), round(meta['x'], 2), round(NULL, 2)",
    "SELECT round(number > 1, 2), round('1.5', 2), round(number || 'x', 2), round(, 2)",
    "SELECT round(CASE WHEN number > 0 THEN number ELSE 0 END, 2), round(units(position), 2)",
    "SELECT round(coalesce(number, year), 2), round(nope, 2), round(n, 2) FROM (SELECT account)",
    // Another table's columns.
    "SELECT round(number, 2) FROM #entries",
    // A FROM filter reads entries, and a name that is no call.
    "SELECT date FROM round(1.5, 2) = 1.5",
    "SELECT number AS round, x.round(number, 2) FROM postings",
    // No round, and a text the scan cannot read.
    "SELECT number, rounds(number, 2)",
    "SELECT round(number, 2) WHERE payee = 'unterminated",
  ])("leaves %s as written", (query) => {
    expect(withStockRoundPlaces(query)).toBe(query);
  });

  it("reads a round nested deeper than it follows as written", () => {
    const depth = 70;
    const query = `SELECT round(${"abs(".repeat(depth)}number${")".repeat(depth)}, 2)`;
    expect(withStockRoundPlaces(query)).toBe(query);
    const held = `SELECT round(${"abs(".repeat(40)}number${")".repeat(40)}, 2)`;
    expect(withStockRoundPlaces(held)).toBe(
      `SELECT round(${Z}${"abs(".repeat(40)}number${")".repeat(40)}, 2)`,
    );
  });

  it("leaves a text with more rounds than it rewrites as written", () => {
    const query = `SELECT 1${", round(number, 2)".repeat(4097)}`;
    expect(withStockRoundPlaces(query)).toBe(query);
    const held = `SELECT 1${", round(number, 2)".repeat(4096)}`;
    expect(withStockRoundPlaces(held)).not.toBe(held);
  });
});
