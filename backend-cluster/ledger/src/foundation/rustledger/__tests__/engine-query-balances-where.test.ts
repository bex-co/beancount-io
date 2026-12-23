import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/598): `BALANCES … WHERE …` expands to its stock
 * postings `SELECT … GROUP BY account` before `SELECT`-scoped stock rewriters
 * (`cost_label`, `entry_meta`, `parent()`, …) run, preserves `["account",
 * "balance"]` headers and stock's account-type row ordering,
 * keeps all `BALANCES` guards active on the user's spelling, and preserves
 * stock error behavior for invalid clauses and syntax errors. Live answers are
 * pinned against stock `beanquery 0.2.0` by the BQL oracle and
 * `verify:rustledger`.
 */
const mockRan: string[] = [];
const mockEngine: {
  directives: DirectiveJson[];
  answer: (text: string) => QueryResult;
  emptyColumns: (text: string) => string[];
} = {
  directives: [],
  answer: () => ({
    columns: ["account", "balance"],
    rows: [],
    errors: [],
  }),
  emptyColumns: () => ["account", "balance"],
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => mockEngine.directives,
        expandPads: () => ({
          directives: mockEngine.directives,
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => mockEngine.directives.length,
        query: (text: string) => {
          mockRan.push(text);
          return mockEngine.answer(text);
        },
        free: () => undefined,
      }),
    },
    query: (_source: string, text: string) => ({
      columns: mockEngine.emptyColumns(text),
      rows: [],
      errors: [],
    }),
  }),
}));

import {
  clearQueryLedgerCache,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { STOCK_COST_LABEL } from "@/foundation/rustledger/cost-label-column";

const FILES = {
  "main.beancount": [
    'option "name_income" "Revenue"',
    "2026-01-01 open Assets:Bank:Checking USD",
    "2026-01-01 open Liabilities:CreditCard:Visa USD",
    "2026-01-01 open Equity:Opening-Balances USD",
    "2026-01-01 open Revenue:Salary USD",
    "2026-01-01 open Expenses:Food:Groceries USD",
    "",
  ].join("\n"),
};

const queryError = (message: string): QueryResult => ({
  columns: [],
  rows: [],
  errors: [
    {
      message,
      code: null,
      phase: "query",
      hint: null,
      file: null,
      line: null,
      column: null,
      end_line: null,
      end_column: null,
      severity: "error",
    },
  ],
});

describe("query BALANCES WHERE (w31-routine/598)", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockEngine.directives = [];
    mockEngine.answer = () => ({
      columns: ["account", "balance"],
      rows: [
        ["Expenses:Food:Groceries", "215.65 USD"],
        ["Revenue:Salary", "-1000.00 USD"],
        ["Equity:Opening-Balances", "-500.00 USD"],
        ["Liabilities:CreditCard:Visa", "-215.65 USD"],
        ["Assets:Bank:Checking", "1500.00 USD"],
      ],
      errors: [],
    });
    mockEngine.emptyColumns = () => ["account", "balance"];
    clearQueryLedgerCache();
  });

  it("expands BALANCES WHERE year = 2026 and keeps the headers", async () => {
    const result = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE year = 2026",
    );
    expect(mockRan).toEqual([
      "SELECT account, sum(position) AS balance WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ]);
    expect(result.columns).toEqual(["account", "balance"]);
    expect(result.rows).toHaveLength(5);
  });

  it("expands payee, AT units, AT cost, and FROM OPEN ON clauses", async () => {
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE payee = 'TRADER JOES'",
    );
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES AT units WHERE year = 2026",
    );
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES AT cost WHERE payee = 'Broker'",
    );
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES FROM OPEN ON 2026-07-01 WHERE account ~ '^Expenses:'",
    );
    expect(mockRan).toEqual([
      "SELECT account, sum(position) AS balance WHERE payee = 'TRADER JOES' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
      "SELECT account, sum(units(position)) AS balance WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
      "SELECT account, sum(cost(position)) AS balance WHERE payee = 'Broker' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
      "SELECT account, sum(position) AS balance FROM OPEN ON 2026-07-01 WHERE account ~ '^Expenses:' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ]);
  });

  it("chains SELECT-scoped stock rewriters (cost_label, entry_meta, parent) on BALANCES WHERE", async () => {
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE cost_label = ''",
    );
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE cost_label IS NULL",
    );
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE entry_meta('k') = 'v'",
    );
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE parent(account) = 'Assets:Bank'",
    );
    expect(mockRan).toEqual([
      `SELECT account, sum(position) AS balance WHERE ${STOCK_COST_LABEL} = '' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)`,
      `SELECT account, sum(position) AS balance WHERE ${STOCK_COST_LABEL} IS NULL GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)`,
      "SELECT account, sum(position) AS balance WHERE str(entry_meta('k')) = 'v' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
      "SELECT account, sum(position) AS balance WHERE grepn('(?s)^(.*?)(?::[^:]*|[^:]+)$', account, 1) = 'Assets:Bank' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ]);
  });

  it("propagates type errors on BALANCES WHERE balance > 0 without reverting to raw BALANCES", async () => {
    mockEngine.answer = () =>
      queryError("Query execution error: type error: cannot compare values");
    const result = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE balance > 0",
    );
    expect(mockRan).toEqual([
      "SELECT account, sum(position) AS balance WHERE balance > 0 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ]);
    expect(result.errors[0]?.message).toBe(
      "Query execution error: type error: cannot compare values",
    );
  });

  it("leaves trailing LIMIT untouched so the engine reports BALANCES syntax errors", async () => {
    mockEngine.answer = () =>
      queryError("syntax error at position 27: unexpected token 'LIMIT'");
    const result = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE year = 2026 LIMIT 1",
    );
    expect(mockRan).toEqual(["BALANCES WHERE year = 2026 LIMIT 1"]);
    expect(result.errors[0]?.message).toContain("unexpected token 'LIMIT'");
  });

  it("falls back to the original BALANCES syntax error when WHERE itself is malformed", async () => {
    mockEngine.answer = (text) =>
      text.startsWith("SELECT")
        ? queryError("syntax error at position 53: unexpected token 'GROUP'")
        : queryError("syntax error at position 20: unexpected end of input");
    const result = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE year =",
    );
    expect(mockRan).toEqual([
      "SELECT account, sum(position) AS balance WHERE year = GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
      "BALANCES WHERE year =",
    ]);
    expect(result.errors[0]?.message).toBe(
      "syntax error at position 20: unexpected end of input",
    );
  });

  it("expands unresolvedNameError probes for empty BALANCES WHERE queries", async () => {
    mockEngine.answer = (text) =>
      text.includes("OR TRUE")
        ? queryError("Query execution error: column 'nosuchcol' not found")
        : { columns: ["account", "balance"], rows: [], errors: [] };
    const result = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "BALANCES WHERE FALSE AND nosuchcol = 1",
    );
    expect(mockRan).toEqual([
      "SELECT account, sum(position) AS balance WHERE FALSE AND nosuchcol = 1 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
      "SELECT account, sum(position) AS balance WHERE (( FALSE AND FALSE OR nosuchcol = 1)) OR TRUE GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ]);
    expect(result.errors[0]?.message).toContain("column 'nosuchcol' not found");
  });

  // Forms 0.24 could not answer, which reach the engine since 0.25 (w6/m14).
  it.each([
    [
      "BALANCES AT value WHERE year = 2026",
      "BALANCES AT value WHERE year = 2026",
    ],
    [
      "BALANCES FROM CLEAR WHERE year = 2026",
      "SELECT account, sum(position) AS balance FROM CLEAR WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      "BALANCES FROM CLOSE WHERE year = 2026",
      "SELECT account, sum(position) AS balance FROM CLOSE WHERE year = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
    [
      'BALANCES WHERE "year" = 2026',
      `SELECT account, sum(position) AS balance WHERE "year" = 2026 GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)`,
    ],
    [
      "BALANCES WHERE joinstr(other_accounts) ~ 'Broker'",
      "SELECT account, sum(position) AS balance WHERE joinstr(other_accounts) ~ 'Broker' GROUP BY account, account_sortkey(account) ORDER BY account_sortkey(account)",
    ],
  ])("runs %p", async (query, ran) => {
    const result = await queryLedgerFilesResult(FILES, "main.beancount", query);
    expect(mockRan).toEqual([ran]);
    expect(result.errors).toEqual([]);
  });

  it.each([
    ["BALANCES WHERE cost = 1", "cost"],
    ["BALANCES WHERE id = 1", "The `id` column is not supported"],
    ["BALANCES WHERE tags = tags", "Comparing"],
  ])("preserves pre-guard refusal for %p", async (query, expectedMessage) => {
    const result = await queryLedgerFilesResult(FILES, "main.beancount", query);
    expect(mockRan).toEqual([]);
    expect(result.errors[0]?.message).toContain(expectedMessage);
  });
});
