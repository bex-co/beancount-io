import type { QueryResult } from "@rustledger/wasm";

/**
 * BQL `BALANCES` rows in stock's order (w31-routine/268).
 *
 * Stock beanquery 0.2.0 expands `BALANCES [AT f] [FROM …] [WHERE …]`
 * (`transform_balances`) to `SELECT account, sum(f(position)) … GROUP BY
 * account, account_sortkey(account) ORDER BY account_sortkey(account)`.
 * `account_sortkey` keys an account by its root's place among the ledger's
 * `name_assets`, `name_liabilities`, `name_equity`, `name_income` and
 * `name_expenses`, then by its name. So the order is defined: the balance
 * sheet, then the income statement. rustledger 0.24.0 lists the rows by name
 * alone, so Equity, Expenses and Income came before Liabilities on MCP, REST
 * and GraphQL.
 *
 * The statement takes no `ORDER BY`, and the engine refuses one on an
 * expression it does not select, so the engine's rows are sorted here by the
 * same key. Values, rows and columns stay the engine's. A root that is none
 * of the five sorts after them, as the engine's own `account_sortkey` puts it
 * (stock refuses such an account before a query runs). The BQL oracle pins the
 * order against stock (`scripts/bql-oracle/`, `source: w31-routine/268`). Remove this
 * once the engine orders `BALANCES` itself: `verify:rustledger` checks the raw
 * engine and fails when it does.
 */
const BALANCES_STATEMENT = /^\s*balances\b/i;

/**
 * `result` with its rows in stock's `BALANCES` order when `query` is a
 * `BALANCES` statement, or `result` itself. `roots` gives the ledger's five
 * root names in stock's order; it is read only for a `BALANCES` statement.
 */
export function withStockBalancesOrder(
  query: string,
  result: QueryResult,
  roots: () => readonly string[],
): QueryResult {
  if (!BALANCES_STATEMENT.test(query) || result.rows.length < 2) {
    return result;
  }
  const accounts = result.rows.map((row) => row[0]);
  if (!accounts.every((account) => typeof account === "string")) {
    return result;
  }
  const order = roots();
  const keyed = result.rows.map((row, index) => {
    const account = accounts[index] as string;
    const root = order.indexOf(account.split(":", 1)[0] as string);
    return { row, type: root === -1 ? order.length : root, account };
  });
  keyed.sort(
    (a, b) =>
      a.type - b.type ||
      (a.account < b.account ? -1 : a.account > b.account ? 1 : 0),
  );
  return { ...result, rows: keyed.map(({ row }) => row) };
}
