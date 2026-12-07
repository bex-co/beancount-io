import type { CellValue, QueryResult } from "@rustledger/wasm";
import { withStockBalancesOrder } from "../stock-balances-order";

/**
 * w31-routine/268: stock's `BALANCES` is `ORDER BY account_sortkey(account)`, which
 * keys an account by its root's place among the ledger's `name_*` options and
 * then by name. The engine lists the rows by name alone. The live answers are
 * pinned against stock beanquery by the BQL oracle (`scripts/bql-oracle/`,
 * `source: w31-routine/268`); these pin the sort.
 */
const ROOTS = ["Assets", "Liabilities", "Equity", "Income", "Expenses"];

const balances = (accounts: string[]): QueryResult => ({
  columns: ["account", "balance"],
  rows: accounts.map((account, index) => [account, `${index}`]),
  errors: [],
});

const sorted = (query: string, accounts: string[], roots = ROOTS) =>
  withStockBalancesOrder(query, balances(accounts), () => roots).rows.map(
    (row) => row[0],
  );

describe("withStockBalancesOrder", () => {
  const alphabetical = [
    "Assets:Bank:Checking",
    "Assets:Cash",
    "Equity:Opening-Balances",
    "Expenses:Food",
    "Expenses:Transport",
    "Income:Salary",
    "Liabilities:CreditCard:Visa",
  ];
  const stock = [
    "Assets:Bank:Checking",
    "Assets:Cash",
    "Liabilities:CreditCard:Visa",
    "Equity:Opening-Balances",
    "Income:Salary",
    "Expenses:Food",
    "Expenses:Transport",
  ];

  it.each([
    "BALANCES",
    "balances",
    "  Balances AT cost",
    "BALANCES AT units FROM year = 2026 WHERE account ~ 'A'",
    "BALANCES WHERE account ~ 'Liabilities|Expenses'",
  ])("orders %p by account type, then by name", (query) => {
    expect(sorted(query, alphabetical)).toEqual(stock);
  });

  it("keeps each row's cells with its account", () => {
    const result = withStockBalancesOrder(
      "BALANCES",
      balances(alphabetical),
      () => ROOTS,
    );
    expect(result.rows[2]).toEqual(["Liabilities:CreditCard:Visa", "6"]);
    expect(result.columns).toEqual(["account", "balance"]);
  });

  it("reads the root names the ledger's options give", () => {
    expect(
      sorted(
        "BALANCES",
        [
          "Assets:Cash",
          "Capital:Opening",
          "Expenses:Food",
          "Liabilities:Card",
          "Revenue:Job",
        ],
        ["Assets", "Liabilities", "Capital", "Revenue", "Expenses"],
      ),
    ).toEqual([
      "Assets:Cash",
      "Liabilities:Card",
      "Capital:Opening",
      "Revenue:Job",
      "Expenses:Food",
    ]);
  });

  it("puts a root that is none of the five last, as the engine's account_sortkey does", () => {
    expect(
      sorted("BALANCES", ["Foo:Bar", "Expenses:Food", "Assets:Cash"]),
    ).toEqual(["Assets:Cash", "Expenses:Food", "Foo:Bar"]);
  });

  it("orders names within a type by name, whatever order the engine gives", () => {
    expect(
      sorted("BALANCES", ["Assets:Cash", "Assets:Bank", "Assets:Bank:Savings"]),
    ).toEqual(["Assets:Bank", "Assets:Bank:Savings", "Assets:Cash"]);
  });

  it.each([
    "SELECT account, sum(position) GROUP BY account",
    "SELECT * FROM balances",
    "JOURNAL 'Assets'",
  ])("leaves %p as the engine answered", (query) => {
    expect(sorted(query, alphabetical)).toEqual(alphabetical);
  });

  it("reads no options for any other statement, or for a refusal", () => {
    const roots = jest.fn(() => ROOTS);
    const refused: QueryResult = { columns: [], rows: [], errors: [] };
    withStockBalancesOrder("SELECT account", balances(alphabetical), roots);
    withStockBalancesOrder("BALANCES", refused, roots);
    expect(roots).not.toHaveBeenCalled();
  });

  it("leaves rows whose first cell is no account name as they are", () => {
    const rows: CellValue[][] = [
      ["Liabilities:Card", "1"],
      [null, "2"],
      ["Equity:Opening", "3"],
    ];
    const result = withStockBalancesOrder(
      "BALANCES",
      { columns: ["account", "balance"], rows, errors: [] },
      () => ROOTS,
    );
    expect(result.rows).toEqual(rows);
  });
});
