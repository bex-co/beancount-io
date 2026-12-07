import { withStockOnly } from "../stock-only";

/**
 * w31-routine/254: stock's `only(c, x)` reads `0 c` when the inventory holds none of
 * `c`; the engine reads NULL. The rewrite's answers are pinned against stock
 * beanquery by the BQL oracle (`scripts/bql-oracle/`, `source: w31-routine/254`) and
 * the raw engine by `verify:rustledger`; these pin its text.
 */
const zero = (c: string, x: string) =>
  `convert(filter_currency(${x}, ${c}), ${c})`;
const zeroOf = (c: string, x: string) =>
  `only(${c}, convert(filter_currency(${x}, coalesce(${c}, '')), coalesce(${c}, '')))`;

describe("withStockOnly", () => {
  it.each([
    // A settled balance and a currency the account never held both read
    // `0 USD`: the engine's own answer stands, the fallback fills the zero.
    [
      "SELECT account, only('USD', units(sum(position))) AS usd GROUP BY account",
      `SELECT account, coalesce(only('USD', units(sum(position))), ${zero("'USD'", "units(sum(position))")}) AS usd GROUP BY account`,
    ],
    // Inside number() and currency(), in any case and spacing, double quotes.
    [
      'SELECT number(ONLY ( "EUR" , sum(position) )) AS n',
      `SELECT number(coalesce(ONLY ( "EUR" , sum(position) ), ${zero('"EUR"', "sum(position)")})) AS n`,
    ],
    // Every clause and subquery.
    [
      "SELECT account FROM (SELECT account, sum(position) AS inv GROUP BY account) WHERE number(only('USD', inv)) = 0 ORDER BY only('USD', inv)",
      `SELECT account FROM (SELECT account, sum(position) AS inv GROUP BY account) WHERE number(coalesce(only('USD', inv), ${zero("'USD'", "inv")})) = 0 ORDER BY coalesce(only('USD', inv), ${zero("'USD'", "inv")})`,
    ],
    [
      "SELECT account GROUP BY account HAVING number(only('USD', units(sum(position)))) = 0",
      `SELECT account GROUP BY account HAVING number(coalesce(only('USD', units(sum(position))), ${zero("'USD'", "units(sum(position))")})) = 0`,
    ],
    // A currency read from a column: NULL stays NULL, as in stock, and
    // convert() never sees a NULL currency.
    [
      "SELECT only(cost_currency, balance) AS b",
      `SELECT coalesce(only(cost_currency, balance), ${zeroOf("cost_currency", "balance")}) AS b`,
    ],
    [
      "SELECT only(lower('USD'), balance) AS b",
      `SELECT coalesce(only(lower('USD'), balance), ${zeroOf("lower('USD')", "balance")}) AS b`,
    ],
    // A call inside another one's arguments: only the inner call is
    // rewritten, so the arguments are repeated once, however deep.
    [
      "SELECT only('USD', filter_currency(balance, currency(only('EUR', balance))))",
      `SELECT only('USD', filter_currency(balance, currency(coalesce(only('EUR', balance), ${zero("'EUR'", "balance")}))))`,
    ],
    // A literal holding the name is no call.
    [
      "SELECT only('USD', balance) AS b WHERE narration ~ 'only('",
      `SELECT coalesce(only('USD', balance), ${zero("'USD'", "balance")}) AS b WHERE narration ~ 'only('`,
    ],
  ])("rewrites %p", (query, expected) => {
    expect(withStockOnly(query)).toBe(expected);
  });

  it.each([
    // The engine refuses another arity under the name the user wrote.
    "SELECT only('USD')",
    "SELECT only('USD', balance, 1)",
    // Other names, qualified names and literals.
    "SELECT myonly('USD', balance), t.only('USD', balance) FROM postings t",
    "SELECT 'only(''USD'', balance)' AS s",
    // An unclosed call: the engine reports it.
    "SELECT only('USD', balance",
    "SELECT account, sum(position) GROUP BY account",
  ])("leaves %p as written", (query) => {
    expect(withStockOnly(query)).toBe(query);
  });
});
