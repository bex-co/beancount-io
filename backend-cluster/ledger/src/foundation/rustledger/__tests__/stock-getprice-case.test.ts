import { withStockGetpriceCase } from "../stock-getprice-case";

/**
 * w6/050: stock upper-cases both `getprice()` currencies, and the engine looks
 * them up as written. The BQL oracle pins the answers against stock beanquery
 * (`scripts/bql-oracle/`, `source: w6/050`); these pin the text.
 */
describe("withStockGetpriceCase", () => {
  it.each([
    ["SELECT getprice('eur', \"Usd\")", "SELECT getprice('EUR', \"USD\")"],
    [
      "SELECT getprice( ('eur') , 'USD', cost_date)",
      "SELECT getprice( ('EUR') , 'USD', cost_date)",
    ],
    [
      "SELECT getprice(currency, 'usd')",
      "SELECT getprice(upper(currency), 'USD')",
    ],
    [
      "SELECT getprice(meta('a'), 'USD', date) WHERE payee = 'usd'",
      "SELECT getprice(upper(meta('a')), 'USD', date) WHERE payee = 'usd'",
    ],
  ])("runs %p in upper case", (query, expected) => {
    expect(withStockGetpriceCase(query)).toBe(expected);
  });

  it.each([
    "SELECT getprice('EUR', 'USD')",
    "SELECT getprice('eur')",
    "SELECT convert(position, 'usd')",
    "SELECT 'getprice(a, b)'",
  ])("leaves %p as written", (query) => {
    expect(withStockGetpriceCase(query)).toBe(query);
  });
});
