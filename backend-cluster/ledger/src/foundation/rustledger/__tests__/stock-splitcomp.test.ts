import {
  MAX_FROM_END,
  splitcompIndexError,
  withStockSplitcomp,
} from "../stock-splitcomp";

/**
 * w6/050: stock counts a negative `splitcomp()` index from the end, and the
 * engine reads it as 0. The BQL oracle pins the answers against stock
 * beanquery (`scripts/bql-oracle/`, `source: w6/050`); these pin the text.
 */
describe("withStockSplitcomp", () => {
  it.each([
    ["SELECT splitcomp(account, ':', -1)", "SELECT leaf(account)"],
    [
      'SELECT SPLITCOMP (account, (":"), (- 3)) AS c',
      "SELECT leaf(parent(parent(account))) AS c",
    ],
    [
      "SELECT splitcomp(splitcomp(a, ':', -2), ':', -1), splitcomp(b, ':', -1)",
      "SELECT leaf(leaf(parent(a))), leaf(b)",
    ],
  ])("runs %p as the engine's own calls", (query, expected) => {
    expect(withStockSplitcomp(query)).toBe(expected);
    expect(splitcompIndexError(query)).toBeUndefined();
  });

  it.each([
    "0",
    "2",
    "-0",
    "1 + 1",
    "day",
    "length(account) % 3",
    "length(substr(account, 0, -1))",
    "int(count(*) / 2)",
  ])("leaves the index %p, which is never negative", (index) => {
    const query = `SELECT splitcomp(account, ':', ${index})`;
    expect(withStockSplitcomp(query)).toBe(query);
    expect(splitcompIndexError(query)).toBeUndefined();
  });

  it.each([
    ["','", "-1"],
    ["sep", "-1"],
    ["':'", `-${MAX_FROM_END + 1}`],
    ["':'", "0 - 1"],
    ["':'", "-day"],
    ["':'", "i"],
    ["':'", "int(meta('i'))"],
    ["':'", `${"1 + ".repeat(300)}1`],
  ])("refuses the separator %s with the index %s", (separator, index) => {
    const query = `SELECT splitcomp(account, ${separator}, ${index})`;
    expect(withStockSplitcomp(query)).toBe(query);
    expect(splitcompIndexError(query)?.errors[0]?.message).toContain(
      "Use leaf(x)",
    );
  });

  it("reads no call inside a string, and leaves a wrong arity to the engine", () => {
    for (const query of [
      "SELECT 'splitcomp(a, b, -1)'",
      "SELECT splitcomp(account, -1)",
    ]) {
      expect(withStockSplitcomp(query)).toBe(query);
      expect(splitcompIndexError(query)).toBeUndefined();
    }
  });
});
