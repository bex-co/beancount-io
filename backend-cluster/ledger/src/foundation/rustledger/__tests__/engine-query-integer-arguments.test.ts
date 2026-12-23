import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/641): the engine runs a computed integer argument
 * of `substr()`, `round()` and `root()` inside `int(…)` and a negative
 * `root()` count as its own `parent()` calls, after the `parent()` rewrite,
 * under the column names the query wrote, and runs the query again with both
 * when it fails. The live answers are pinned against stock beanquery by the
 * BQL oracle in `verify:rustledger`. Here the loader is stubbed and records
 * what it runs and what it names.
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

describe("query integer arguments", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockNamed.length = 0;
    clearQueryLedgerCache();
  });

  it("runs a computed position inside int(…) under the name the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: ["substr(narration, 0, int(length(narration) - 3))"],
      rows: [["Buying grocer"]],
      errors: [],
    });
    const query = "SELECT substr(narration, 0, length(narration) - 3)";
    const result = await run(query);
    expect(mockRan).toEqual([
      "SELECT substr(narration, 0, int(length(narration) - 3))",
    ]);
    expect(mockNamed).toContain(query);
    expect(result.columns).toEqual(["written"]);
    expect(result.rows).toEqual([["Buying grocer"]]);
  });

  it("runs a negative root() count as the engine's own parent() calls", async () => {
    mockEngine.answer = () => ({ columns: ["p", "r"], rows: [], errors: [] });
    await run("SELECT parent(account) AS p, root(account, -2) AS r");
    expect(mockRan).toEqual([
      `SELECT grepn('${STOCK_PARENT_PATTERN}', account, 1) AS p, coalesce(parent(parent(account)), grep('^', account)) AS r`,
    ]);
  });

  it("keeps both when the query runs again after a failure", async () => {
    mockEngine.answer = () => failure("type error: something else");
    const result = await run(
      "SELECT parent(account), round(number, 3 - 1), root(account, -1)",
    );
    expect(mockRan).toEqual([
      `SELECT grepn('${STOCK_PARENT_PATTERN}', account, 1), round(0.0000000000000000000000000000 + number, int(3 - 1)), coalesce(parent(account), grep('^', account))`,
      "SELECT parent(account), round(0.0000000000000000000000000000 + number, int(3 - 1)), coalesce(parent(account), grep('^', account))",
    ]);
    expect(result.errors[0]?.message).toBe("type error: something else");
  });

  it("runs the integers the engine reads as written", async () => {
    mockEngine.answer = () => ({ columns: ["s"], rows: [], errors: [] });
    const query =
      "SELECT substr(narration, 0, 13) AS s, root(account, 2), round(number, number)";
    await run(query);
    expect(mockRan).toEqual([query]);
    expect(mockNamed).not.toContain(query);
  });
});
