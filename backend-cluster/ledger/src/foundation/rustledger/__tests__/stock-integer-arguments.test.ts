import {
  MAX_DROPPED,
  withStockIntegerArguments,
} from "../stock-integer-arguments";

/**
 * w31-routine/641: stock types integer `+ - *` as an integer and the engine as
 * a whole decimal, which its `substr()`, `round()` and `root()` refuse, and
 * stock reads a negative `root()` count as components to drop, which the
 * engine refuses. The BQL oracle pins the answers against stock beanquery
 * (`scripts/bql-oracle/`, `source: w31-routine/641`); these pin the text.
 */
const ROOT = (text: string, dropped: number) =>
  `coalesce(${"parent(".repeat(dropped)}${text}${")".repeat(dropped)}, grep('^', ${text}))`;

describe("withStockIntegerArguments", () => {
  it.each([
    [
      "SELECT substr(narration, 0, length(narration) - 3) AS s",
      "SELECT substr(narration, 0, int(length(narration) - 3)) AS s",
    ],
    [
      "SELECT substr(account, 1 + 1, 2 * 2) AS s",
      "SELECT substr(account, int(1 + 1), int(2 * 2)) AS s",
    ],
    [
      "SELECT round(number, 3 - 1) AS r",
      "SELECT round(number, int(3 - 1)) AS r",
    ],
    [
      "SELECT root(account, year(date) - 2014) AS r",
      "SELECT root(account, int(year(date) - 2014)) AS r",
    ],
    // Integer columns, parentheses, `%` over a decimal, a negated sum, and
    // the aggregates stock types as integers.
    [
      "SELECT root(account, year - 2014)",
      "SELECT root(account, int(year - 2014))",
    ],
    ["SELECT root(account, (1 + 1))", "SELECT root(account, int((1 + 1)))"],
    ["SELECT root(account, (1+1) % 3)", "SELECT root(account, int((1+1) % 3))"],
    ["SELECT round(number, -(1 + 1))", "SELECT round(number, int(-(1 + 1)))"],
    ["SELECT root('A:B:C', sum(1))", "SELECT root('A:B:C', int(sum(1)))"],
    [
      "SELECT root('A:B:C', max(1 + 1))",
      "SELECT root('A:B:C', int(max(1 + 1)))",
    ],
    [
      "SELECT root(account, month(date) + day(date))",
      "SELECT root(account, int(month(date) + day(date)))",
    ],
    [
      "SELECT root(account, date_diff(date, 2015-01-03) * 1)",
      "SELECT root(account, int(date_diff(date, 2015-01-03) * 1))",
    ],
    // Any case and spacing; a string holding operators is one value.
    [
      "SELECT SUBSTR( narration , 0 , LENGTH('a+b') - 1 )",
      "SELECT SUBSTR( narration , 0 , int(LENGTH('a+b') - 1) )",
    ],
    // Every clause, and each call of a nest.
    [
      "SELECT count(*) WHERE substr(narration, 0, length(narration) - 3) = 'x' GROUP BY root(account, 1 + 1) ORDER BY root(account, 1 + 1)",
      "SELECT count(*) WHERE substr(narration, 0, int(length(narration) - 3)) = 'x' GROUP BY root(account, int(1 + 1)) ORDER BY root(account, int(1 + 1))",
    ],
    [
      "SELECT root(account, length(substr(narration, 0, 1 + 1)) - 1)",
      "SELECT root(account, int(length(substr(narration, 0, int(1 + 1))) - 1))",
    ],
  ])("wraps the computed integer in %p", (query, expected) => {
    expect(withStockIntegerArguments(query)).toBe(expected);
  });

  it.each([
    // Integers on both sides already.
    "SELECT substr(narration, 0, 13), substr(narration, -3), substr(narration, 0, length(narration))",
    "SELECT root(account, 2), root(account, year), root(account, 5 % 3), root(account, int(1 + 1))",
    "SELECT round(number, 2), round(number, min(year)), root('A:B', count(*))",
    // Decimals in stock too, which it refuses.
    "SELECT round(number, number), round(number, 4 / 2), round(number, 1.0 + 1)",
    "SELECT root(account, abs(1 + 1)), root(account, NULL)",
    // Values this scan cannot type, and other arguments.
    "SELECT substr(n, 0, k - 1) FROM (SELECT narration AS n, length(narration) AS k)",
    "SELECT root(account, meta('n') - 1), round(number, count(DISTINCT year) - 1)",
    "SELECT substr(narration, 0, 1 + 1 = 2), splitcomp(account, ':', 1 + 1)",
    "SELECT round(1 + 1), substr(narration + 'x', 0, 3)",
    "SELECT substr(narration, 0, length('unclosed) - 1)",
    "SELECT 'root(account, 1 + 1)' AS s, t.root(account, 1 + 1)",
  ])("leaves %p as written", (query) => {
    expect(withStockIntegerArguments(query)).toBe(query);
  });

  it.each([
    ["SELECT root(account, -1) AS r", `SELECT ${ROOT("account", 1)} AS r`],
    ["SELECT root(account, - 2)", `SELECT ${ROOT("account", 2)}`],
    ["SELECT root(account, (-3))", `SELECT ${ROOT("account", 3)}`],
    ["SELECT root(account, -(4))", `SELECT ${ROOT("account", 4)}`],
    [
      `SELECT root( payee , -${MAX_DROPPED})`,
      `SELECT ${ROOT("payee", MAX_DROPPED)}`,
    ],
    [
      "SELECT root(account, -1) AS p, count(*) GROUP BY p ORDER BY root(account, -1)",
      `SELECT ${ROOT("account", 1)} AS p, count(*) GROUP BY p ORDER BY ${ROOT("account", 1)}`,
    ],
    // A nest reads the inner call into the outer's text.
    [
      "SELECT root(root(account, -1), -2)",
      `SELECT ${ROOT(ROOT("account", 1), 2)}`,
    ],
    // After the integer arguments: a computed one inside the text.
    [
      "SELECT root(substr(account, 0, length(account) - 1), -1)",
      `SELECT ${ROOT("substr(account, 0, int(length(account) - 1))", 1)}`,
    ],
  ])("reads the negative count in %p as stock does", (query, expected) => {
    expect(withStockIntegerArguments(query)).toBe(expected);
  });

  it.each([
    "SELECT root(account, 0), root(account, -0), root(account, --1)",
    `SELECT root(account, -${MAX_DROPPED + 1})`,
    "SELECT root(account, int(1 - 2)), root(account, -1.0), root(account)",
    "SELECT root(account, -1, 2), root(account, -year)",
  ])("leaves the count in %p for the engine", (query) => {
    expect(withStockIntegerArguments(query)).toBe(query);
  });

  it("leaves a nest too deep to read twice as written", () => {
    let text = "account";
    for (let i = 0; i < 9; i += 1) text = `root(${text}, -1)`;
    const query = `SELECT ${text}`;
    expect(withStockIntegerArguments(query)).toBe(query);
    const shallow = `SELECT ${"root(".repeat(8)}account${", -1)".repeat(8)}`;
    expect(withStockIntegerArguments(shallow)).not.toBe(shallow);
  });
});
