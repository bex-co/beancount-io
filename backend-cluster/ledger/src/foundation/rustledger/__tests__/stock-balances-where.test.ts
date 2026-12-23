import { withStockBalancesWhere } from "../stock-balances-where";

/**
 * w31-routine/598: `@rustledger/wasm` 0.24.0 evaluates `BALANCES … WHERE …`
 * over its post-aggregation `(account, balance)` subquery rather than
 * postings, crashing on every postings column other than `account`. Stock
 * `beanquery 0.2.0` (`transform_balances`) expands `BALANCES` to a postings
 * `SELECT … GROUP BY account`.
 */
describe("withStockBalancesWhere", () => {
  it.each([
    [
      "BALANCES WHERE year = 2026",
      "SELECT account, sum(position) AS balance WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES WHERE payee = 'TRADER JOES'",
      "SELECT account, sum(position) AS balance WHERE payee = 'TRADER JOES' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES AT units WHERE year = 2026",
      "SELECT account, sum(units(position)) AS balance WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES AT cost WHERE payee = 'Broker'",
      "SELECT account, sum(cost(position)) AS balance WHERE payee = 'Broker' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "  balances\n  At COST\n  fRoM year = 2026\n  WhErE payee = 'TRADER JOES'; ",
      "SELECT account, sum(cost(position)) AS balance FROM year = 2026 WHERE payee = 'TRADER JOES' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES FROM OPEN ON 2026-07-01 WHERE account ~ '^Expenses:'",
      "SELECT account, sum(position) AS balance FROM OPEN ON 2026-07-01 WHERE account ~ '^Expenses:' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES FROM OPEN ON 2026-01-01 CLOSE ON 2026-07-01 WHERE year = 2026",
      "SELECT account, sum(position) AS balance FROM OPEN ON 2026-01-01 CLOSE ON 2026-07-01 WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES FROM (year = 2026) WHERE payee = 'TRADER JOES'",
      "SELECT account, sum(position) AS balance FROM (year = 2026) WHERE payee = 'TRADER JOES' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES WHERE cost_label = ''",
      "SELECT account, sum(position) AS balance WHERE cost_label = '' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES WHERE cost_label IS NULL",
      "SELECT account, sum(position) AS balance WHERE cost_label IS NULL GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES WHERE entry_meta('k') = 'v'",
      "SELECT account, sum(position) AS balance WHERE entry_meta('k') = 'v' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES WHERE balance > 0",
      "SELECT account, sum(position) AS balance WHERE balance > 0 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    // Single bare-word FROM stays in the postings entry-filter grammar rather
    // than resolving as a table name in SELECT.
    [
      "BALANCES FROM accounts WHERE year = 2026",
      "SELECT account, sum(position) AS balance FROM (accounts) WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES FROM payee WHERE year = 2026",
      "SELECT account, sum(position) AS balance FROM (payee) WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES FROM prices WHERE year = 2026",
      "SELECT account, sum(position) AS balance FROM (prices) WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES FROM TRUE WHERE year = 2026",
      "SELECT account, sum(position) AS balance FROM (TRUE) WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    // Clause keywords inside string literals, brackets, or dotted names do not
    // confuse clause boundaries.
    [
      "BALANCES FROM payee = 'WHERE' WHERE narration = 'LIMIT 1'",
      "SELECT account, sum(position) AS balance FROM payee = 'WHERE' WHERE narration = 'LIMIT 1' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES WHERE entry.order = 1 AND meta['limit'] = 'ok'",
      "SELECT account, sum(position) AS balance WHERE entry.order = 1 AND meta['limit'] = 'ok' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES WHERE ((year = 1999)) OR TRUE",
      "SELECT account, sum(position) AS balance WHERE ((year = 1999)) OR TRUE GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
  ])("rewrites %p", (input, expected) => {
    expect(withStockBalancesWhere(input)).toBe(expected);
  });

  it.each([
    // WHERE-less BALANCES stay on the native path.
    "BALANCES",
    "BALANCES;",
    "BALANCES AT cost",
    "BALANCES AT units",
    "BALANCES FROM year = 2026",
    "BALANCES FROM OPEN ON 2026-07-01",
    "BALANCES FROM payee = 'WHERE'",
    // Other statements.
    "SELECT account, sum(position) WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    "JOURNAL 'Assets:Cash' FROM year = 2026",
    "PRINT FROM year = 2026",
    // Unsupported or malformed AT clauses stay for atValueError / the engine.
    "BALANCES AT value WHERE year = 2026",
    "BALANCES AT convert WHERE year = 2026",
    "BALANCES AT nosuchfn WHERE year = 2026",
    "BALANCES AT 123 WHERE year = 2026",
    'BALANCES AT "cost" WHERE year = 2026',
    "BALANCES AT cost() WHERE year = 2026",
    "BALANCES AT cost AT units WHERE year = 2026",
    // Forbidden SELECT-only trailing clauses must never sneak past BALANCES syntax.
    "BALANCES WHERE year = 2026 LIMIT 1",
    "BALANCES WHERE year = 2026 ORDER BY account",
    "BALANCES WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    "BALANCES WHERE year = 2026 HAVING count(*) > 0",
    "BALANCES WHERE year = 2026 PIVOT BY account",
    "BALANCES WHERE year = 2026 WHERE payee = 'X'",
    "BALANCES WHERE year = 2026 FROM year = 2026",
    "BALANCES WHERE year = 2026 UNION SELECT account, sum(position) GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    "BALANCES FROM year = 2026 LIMIT 1 WHERE payee = 'X'",
    // Table-only FROM shapes rejected by BALANCES.
    "BALANCES FROM #entries WHERE year = 2026",
    "BALANCES FROM #postings WHERE year = 2026",
    "BALANCES FROM (SELECT account FROM postings) WHERE year = 2026",
    // Multi-statement, empty, unbalanced, or unterminated queries.
    "BALANCES WHERE year = 2026; SELECT 1",
    "BALANCES WHERE year = 2026;;",
    "BALANCES WHERE",
    "BALANCES WHERE ;",
    "BALANCES FROM WHERE year = 2026",
    "BALANCES foo WHERE year = 2026",
    "BALANCES WHERE (year = 2026",
    "BALANCES WHERE year = 2026)",
    "BALANCES WHERE meta['k' = 'v'",
    "BALANCES WHERE payee = 'unterminated",
  ])("leaves %p unchanged", (query) => {
    expect(withStockBalancesWhere(query)).toBe(query);
  });
});
