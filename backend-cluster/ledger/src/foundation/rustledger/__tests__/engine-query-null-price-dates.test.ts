import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/643): the engine runs a `getprice()` or a
 * `convert()` of an amount whose date can read NULL inside `possign(…,
 * str(<date>))`, under the column names the query wrote, keeps that when it
 * runs the query again after a failure, and checks a `convert()` of an
 * inventory once the query has answered. The live answers are pinned against
 * stock beanquery by the BQL oracle in `verify:rustledger`. Here the loader is
 * stubbed and records what it runs and what it names.
 */
const mockRan: string[] = [];
const mockNamed: string[] = [];
const mockEngine: { answer: (text: string) => QueryResult } = {
  answer: () => ({ columns: [], rows: [], errors: [] }),
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => [] as DirectiveJson[],
        expandPads: () => ({
          directives: [] as DirectiveJson[],
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => 0,
        query: (text: string) => {
          mockRan.push(text);
          return mockEngine.answer(text);
        },
        free: () => undefined,
      }),
    },
    // The empty-ledger run that names the columns as the query wrote them.
    query: (_source: string, text: string) => {
      mockNamed.push(text);
      return { columns: ["written"], rows: [], errors: [] };
    },
  }),
}));

import {
  clearQueryLedgerCache,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { STOCK_PARENT_PATTERN } from "@/foundation/rustledger/parent-leaf-functions";

const FILES = {
  "main.beancount": "2026-01-01 open Assets:Cash USD\n",
};

const run = (query: string) =>
  queryLedgerFilesResult(FILES, "main.beancount", query);

const failure = (message: string): QueryResult =>
  ({
    columns: [],
    rows: [],
    errors: [{ message, severity: "error" }],
  }) as unknown as QueryResult;

describe("query NULL price dates", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockNamed.length = 0;
    clearQueryLedgerCache();
  });

  it("runs a NULL-able date inside possign() under the name the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: ["possign(getprice('EUR', 'USD', cost_date), str(cost_date))"],
      rows: [[null]],
      errors: [],
    });
    const query = "SELECT getprice('EUR', 'USD', cost_date)";
    const result = await run(query);
    expect(mockRan).toEqual([
      "SELECT possign(getprice('EUR', 'USD', cost_date), str(cost_date))",
    ]);
    expect(mockNamed).toContain(query);
    expect(result.columns).toEqual(["written"]);
    expect(result.rows).toEqual([[null]]);
  });

  it("keeps it when the query runs again after a failure", async () => {
    mockEngine.answer = () => failure("type error: something else");
    const result = await run(
      "SELECT parent(account), convert(units(position), 'USD', cost_date)",
    );
    expect(mockRan).toEqual([
      `SELECT grepn('${STOCK_PARENT_PATTERN}', account, 1), possign(convert(units(position), 'USD', cost_date), str(cost_date))`,
      "SELECT parent(account), possign(convert(units(position), 'USD', cost_date), str(cost_date))",
    ]);
    expect(result.errors[0]?.message).toBe("type error: something else");
  });

  it("refuses a convert() of an inventory whose date read NULL", async () => {
    mockEngine.answer = (text) =>
      text.includes("date(coalesce(")
        ? failure(
            "Query execution error: type error: DATE: cannot parse 'NULL price date' as date",
          )
        : {
            columns: ["c"],
            rows: [[{ number: "2400", currency: "USD" }]],
            errors: [],
          };
    const query =
      "SELECT convert(sum(position), 'USD', max(cost_date)) AS c WHERE account = 'Assets:Cash'";
    const result = await run(query);
    // The unresolved-name probe of a one-row aggregate runs in between.
    expect(mockRan[0]).toBe(query);
    expect(mockRan[mockRan.length - 1]).toBe(
      "SELECT convert(sum(position), 'USD', date(coalesce(max(cost_date), 'NULL price date'))) AS c WHERE account = 'Assets:Cash'",
    );
    expect(result.rows).toEqual([]);
    expect(result.errors[0]?.message).toMatch(
      /^A date given to convert\(\) reads NULL on a row it converts \(max\(cost_date\)\)/,
    );
  });

  it("keeps the answer when the checked date never read NULL", async () => {
    mockEngine.answer = () => ({ columns: ["c"], rows: [[null]], errors: [] });
    const query =
      "SELECT convert(sum(position), 'USD', max(cost_date)) AS c WHERE cost_date IS NOT NULL";
    const result = await run(query);
    expect(mockRan[mockRan.length - 1]).toContain(
      "date(coalesce(max(cost_date), 'NULL price date'))",
    );
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([[null]]);
  });

  it("runs dates that never read NULL as written, and checks nothing", async () => {
    mockEngine.answer = () => ({ columns: ["g"], rows: [], errors: [] });
    const query =
      "SELECT getprice('EUR', 'USD', date) AS g, convert(sum(position), 'USD', max(date)), getprice('EUR', 'USD', 2025-01-01)";
    await run(query);
    expect(mockRan).toEqual([query]);
  });
});
