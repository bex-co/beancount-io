import { withStockNullSums } from "../stock-null-sums";

/**
 * w31-routine/652: stock's `sum()` of a group whose values are all NULL reads
 * its type's zero, the engine's NULL. The BQL oracle pins the answers
 * against stock beanquery (`scripts/bql-oracle/`, `source:
 * w31-routine/652`); these pin the text the engine runs.
 */
const NUMBER_ZERO = "sum(0)";
const INVENTORY_ZERO = "sum(convert(0.0, 'USD'))";

describe("withStockNullSums", () => {
  it.each([
    [
      "SELECT account, sum(cost_number) AS s GROUP BY account",
      `SELECT account, coalesce(sum(cost_number), ${NUMBER_ZERO}) AS s GROUP BY account`,
    ],
    // Every clause an aggregate is computed in.
    [
      "SELECT account GROUP BY account HAVING sum(cost_number) = 0 ORDER BY sum(cost_number)",
      `SELECT account GROUP BY account HAVING coalesce(sum(cost_number), ${NUMBER_ZERO}) = 0 ORDER BY coalesce(sum(cost_number), ${NUMBER_ZERO})`,
    ],
    // The sum is read where it stands: in arithmetic, a call, a sign.
    [
      "SELECT sum(cost_number) + 1, -sum(cost_number), abs(SUM ( cost_number ))",
      `SELECT coalesce(sum(cost_number), ${NUMBER_ZERO}) + 1, -coalesce(sum(cost_number), ${NUMBER_ZERO}), abs(coalesce(SUM ( cost_number ), ${NUMBER_ZERO}))`,
    ],
    // Numbers computed from a value that can read NULL.
    [
      "SELECT sum(number(price)) * 2",
      `SELECT coalesce(sum(number(price)), ${NUMBER_ZERO}) * 2`,
    ],
    [
      "SELECT sum(-cost_number), sum(neg(cost_number)), sum(cost_number * number)",
      `SELECT coalesce(sum(-cost_number), ${NUMBER_ZERO}), coalesce(sum(neg(cost_number)), ${NUMBER_ZERO}), coalesce(sum(cost_number * number), ${NUMBER_ZERO})`,
    ],
    [
      "SELECT sum(safediv(cost_number, 2)), sum(year(cost_date)), sum(getprice('EUR', 'USD'))",
      `SELECT coalesce(sum(safediv(cost_number, 2)), ${NUMBER_ZERO}), coalesce(sum(year(cost_date)), ${NUMBER_ZERO}), coalesce(sum(getprice('EUR', 'USD')), ${NUMBER_ZERO})`,
    ],
    // A number read from a value this cannot type is a number all the same.
    [
      "SELECT sum(decimal(meta('x')))",
      `SELECT coalesce(sum(decimal(meta('x'))), ${NUMBER_ZERO})`,
    ],
    [
      "SELECT sum((2 - -cost_number) % 3)",
      `SELECT coalesce(sum((2 - -cost_number) % 3), ${NUMBER_ZERO})`,
    ],
    // Amounts, positions and inventories sum to an inventory.
    [
      "SELECT sum(price), units(sum(price)), sum(convert(price, 'EUR'))",
      `SELECT coalesce(sum(price), ${INVENTORY_ZERO}), units(coalesce(sum(price), ${INVENTORY_ZERO})), coalesce(sum(convert(price, 'EUR')), ${INVENTORY_ZERO})`,
    ],
    // filter_currency() of a position in another currency reads NULL.
    [
      "SELECT only('EUR', sum(filter_currency(position, 'EUR')))",
      `SELECT only('EUR', coalesce(sum(filter_currency(position, 'EUR')), ${INVENTORY_ZERO}))`,
    ],
    // The postings tables: `FROM postings`, `FROM #postings`, a FROM filter.
    [
      "SELECT sum(cost_number) FROM postings WHERE account = 'Assets:Cash'",
      `SELECT coalesce(sum(cost_number), ${NUMBER_ZERO}) FROM postings WHERE account = 'Assets:Cash'`,
    ],
    [
      "SELECT sum(cost_number) FROM #postings",
      `SELECT coalesce(sum(cost_number), ${NUMBER_ZERO}) FROM #postings`,
    ],
    [
      "SELECT sum(cost_number) FROM OPEN ON 2026-01-01 CLOSE",
      `SELECT coalesce(sum(cost_number), ${NUMBER_ZERO}) FROM OPEN ON 2026-01-01 CLOSE`,
    ],
    // A subquery's column reads as the expression it is given there.
    [
      "SELECT account, sum(cost_number) FROM (SELECT account, cost_number) GROUP BY account",
      `SELECT account, coalesce(sum(cost_number), ${NUMBER_ZERO}) FROM (SELECT account, cost_number) GROUP BY account`,
    ],
    [
      "SELECT g, sum(c), sum(p) FROM (SELECT account AS g, cost_number AS c, price AS p) GROUP BY g",
      `SELECT g, coalesce(sum(c), ${NUMBER_ZERO}), coalesce(sum(p), ${INVENTORY_ZERO}) FROM (SELECT account AS g, cost_number AS c, price AS p) GROUP BY g`,
    ],
    [
      "SELECT sum(c) FROM (SELECT * FROM (SELECT number(price) AS c))",
      `SELECT coalesce(sum(c), ${NUMBER_ZERO}) FROM (SELECT * FROM (SELECT number(price) AS c))`,
    ],
    // Inside a subquery too.
    [
      "SELECT * FROM (SELECT account, sum(cost_number) AS s GROUP BY account) WHERE s = 0",
      `SELECT * FROM (SELECT account, coalesce(sum(cost_number), ${NUMBER_ZERO}) AS s GROUP BY account) WHERE s = 0`,
    ],
    // A subquery's aggregate is rewritten where it stands, not where it is read.
    [
      "SELECT sum(s) FROM (SELECT account, sum(cost_number) AS s GROUP BY account)",
      `SELECT sum(s) FROM (SELECT account, coalesce(sum(cost_number), ${NUMBER_ZERO}) AS s GROUP BY account)`,
    ],
    // coalesce() can read NULL only when each of its arguments can.
    [
      "SELECT sum(coalesce(cost_number, number(price)))",
      `SELECT coalesce(sum(coalesce(cost_number, number(price))), ${NUMBER_ZERO})`,
    ],
  ])("rewrites %s", (query, expected) => {
    expect(withStockNullSums(query)).toBe(expected);
  });

  it.each([
    // No value of these reads NULL.
    "SELECT account, sum(number), sum(position), sum(units(position)) GROUP BY account",
    "SELECT sum(weight), sum(cost(position)), sum(convert(position, 'USD')), sum(number(weight))",
    "SELECT sum(0), sum(1.5), sum(year), sum(coalesce(cost_number, number))",
    // What this cannot type.
    "SELECT sum(meta('x')), sum(CASE WHEN cost_number IS NULL THEN 0 ELSE 1 END)",
    "SELECT sum(entry.cost_number), sum(meta['x']), sum(cost_number > 0)",
    "SELECT sum(NULL), sum(DISTINCT cost_number), sum(cost_number, 2), sum()",
    "SELECT sum(cost_number || 'x'), sum(*), sum(* cost_number), sum('a' + payee)",
    // Another table's columns, an unknown column.
    "SELECT sum(cost_number) FROM #entries",
    "SELECT sum(nope) FROM (SELECT account)",
    "SELECT sum(s) GROUP BY account",
    // A window, and a name that is no call.
    "SELECT sum(cost_number) OVER (PARTITION BY account)",
    "SELECT cost_number AS sum, x.sum(cost_number) FROM postings",
    // Outside the clauses an aggregate is computed in.
    "SELECT account WHERE sum(cost_number) = 0 GROUP BY account",
    // No sum, and a text the scan cannot read.
    "SELECT cost_number, summary(cost_number)",
    "SELECT sum(cost_number) WHERE payee = 'unterminated",
  ])("leaves %s as written", (query) => {
    expect(withStockNullSums(query)).toBe(query);
  });

  it("reads each argument of a nested call once", () => {
    const depth = 40;
    const query = `SELECT sum(${"abs(".repeat(depth)}cost_number${")".repeat(depth)})`;
    expect(withStockNullSums(query)).toBe(
      `SELECT coalesce(sum(${"abs(".repeat(depth)}cost_number${")".repeat(depth)}), ${NUMBER_ZERO})`,
    );
  });

  it("leaves a text with more sums than it rewrites as written", () => {
    const query = `SELECT 1${", sum(cost_number)".repeat(4097)}`;
    expect(withStockNullSums(query)).toBe(query);
    const held = `SELECT 1${", sum(cost_number)".repeat(4096)}`;
    expect(withStockNullSums(held)).not.toBe(held);
  });
});
