import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/372): the engine runs a metadata value compared with a
 * typed one with stock's conversion written out, under the column names the
 * query wrote, and keeps the conversion when another rewrite's query fails
 * and the query runs again as written. The live answers are pinned against
 * stock beanquery by the BQL oracle in `verify:rustledger`. Here the loader is
 * stubbed and records what it runs.
 */
const mockRan: string[] = [];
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
    query: () => ({ columns: mockEngine.names, rows: [], errors: [] }),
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

describe("query metadata compared with a typed value", () => {
  beforeEach(() => {
    mockRan.length = 0;
    clearQueryLedgerCache();
    mockEngine.answer = () => ({ columns: [], rows: [], errors: [] });
    mockEngine.names = [];
  });

  it("runs the conversion, under the names the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: ["str(entry_meta('check')) = '1234'"],
      rows: [[true]],
      errors: [],
    });
    mockEngine.names = ["entry_meta('check') = '1234'"];
    const result = await run(
      "SELECT entry_meta('check') = '1234' WHERE entry_meta('due') < '2026-10-01'",
    );
    expect(mockRan).toEqual([
      "SELECT str(entry_meta('check')) = '1234' WHERE str(entry_meta('due')) < '2026-10-01'",
    ]);
    expect(result.columns).toEqual(["entry_meta('check') = '1234'"]);
    expect(result.rows).toEqual([[true]]);
  });

  it("keeps the conversion when another rewrite fails and the query runs again", async () => {
    mockEngine.answer = (text) => ({
      columns: [],
      rows: [],
      errors: [
        {
          message: `PARENT expects in ${text}`,
          severity: "error",
        } as QueryResult["errors"][number],
      ],
    });
    // parent() is rewritten; findfirst() was until 0.25 (w6/m14).
    await run("SELECT parent(1) AS p WHERE entry_meta('check') = '1'");
    const converted =
      "SELECT parent(1) AS p WHERE str(entry_meta('check')) = '1'";
    expect(mockRan).toEqual([withStockParentLeaf(converted), converted]);
  });

  it("runs a query with no metadata comparison as written", async () => {
    const query =
      "SELECT entry_meta('check'), narration WHERE entry_meta('check') IS NOT NULL";
    await run(query);
    expect(mockRan[0]).toBe(query);
  });
});
