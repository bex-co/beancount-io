import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/210): the engine runs `parent()` and `leaf()` as stock
 * reads them. A rewritten query that fails runs again as written, so the error
 * reads the user's spelling. One that succeeds keeps the column names the
 * engine gives the query as written, which come from an empty ledger. The live
 * answers are pinned against stock beanquery by the BQL oracle in
 * `verify:rustledger`. Here the loader is stubbed and records what it runs.
 */
const mockRan: string[] = [];
const mockNamed: string[] = [];
const mockEngine: {
  answer: (text: string) => QueryResult;
  names: string[];
} = {
  answer: () => ({ columns: [], rows: [], errors: [] }),
  names: [],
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
    query: (source: string, text: string) => {
      mockNamed.push(`${JSON.stringify(source)} ${text}`);
      return { columns: mockEngine.names, rows: [], errors: [] };
    },
  }),
}));

import {
  clearQueryLedgerCache,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { withStockParentLeaf } from "@/foundation/rustledger/parent-leaf-functions";

const FILES = {
  "main.beancount": "2026-01-01 open Assets:Cash USD\n",
};

const run = (query: string) =>
  queryLedgerFilesResult(FILES, "main.beancount", query);

describe("query parent() and leaf()", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockNamed.length = 0;
    clearQueryLedgerCache();
  });

  it("runs the stock reading under the names the query wrote", async () => {
    const query =
      "SELECT parent(parent(account)), count(*) AS n GROUP BY parent(parent(account))";
    mockEngine.answer = () => ({
      columns: ["grepn(…)", "n"],
      rows: [["", 15]],
      errors: [],
    });
    mockEngine.names = ["parent(parent(account))", "n"];
    const result = await run(query);
    expect(mockRan).toEqual([withStockParentLeaf(query)]);
    expect(mockNamed).toEqual([`"" ${query}`]);
    expect(result.columns).toEqual(["parent(parent(account))", "n"]);
    expect(result.rows).toEqual([["", 15]]);
  });

  it("names a PIVOT BY's key column and keeps its value columns", async () => {
    const query =
      "SELECT parent(parent(account)), year, count(*) GROUP BY 1, 2 PIVOT BY 1, 2";
    mockEngine.answer = () => ({
      columns: ["grepn(…)/year", "2025", "2026"],
      rows: [["", 5, 10]],
      errors: [],
    });
    mockEngine.names = ["parent(parent(account))/year"];
    const result = await run(query);
    expect(result.columns).toEqual([
      "parent(parent(account))/year",
      "2025",
      "2026",
    ]);
  });

  it("runs a failing rewrite again as written, for the user's error", async () => {
    const query = "SELECT parent(1) AS p";
    mockEngine.answer = (text) => ({
      columns: [],
      rows: [],
      errors: [
        {
          message: text === query ? "PARENT expects" : "GREPN expects",
          severity: "error",
        } as QueryResult["errors"][number],
      ],
    });
    const result = await run(query);
    expect(mockRan).toEqual([withStockParentLeaf(query), query]);
    expect(mockNamed).toEqual([]);
    expect(result.errors[0]?.message).toBe("PARENT expects");
  });

  it("runs a query without the calls once, as written", async () => {
    mockEngine.answer = () => ({ columns: ["r"], rows: [], errors: [] });
    await run("SELECT root(account, 1) AS r");
    expect(mockRan).toEqual(["SELECT root(account, 1) AS r"]);
    expect(mockNamed).toEqual([]);
  });
});
