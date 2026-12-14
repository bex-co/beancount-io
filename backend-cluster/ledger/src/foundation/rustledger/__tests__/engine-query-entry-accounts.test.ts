import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/249): the engine reads `accounts` on `#entries` as stock
 * does, from the parsed ledger's own directives, refuses the reads it cannot
 * answer before they run, and keeps the column names of the query as written.
 * The live answers are pinned against stock beanquery by the BQL oracle in
 * `verify:rustledger`. Here the loader is stubbed and records what it runs.
 */
const mockRan: string[] = [];
const mockEngine: {
  answer: (text: string) => QueryResult;
  names: string[];
  directiveReads: number;
} = {
  answer: () => ({ columns: [], rows: [], errors: [] }),
  names: [],
  directiveReads: 0,
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => {
          mockEngine.directiveReads += 1;
          return [
            {
              type: "open",
              date: "2026-01-01",
              account: "Assets:Cash",
              currencies: ["USD"],
            },
            {
              type: "balance",
              date: "2026-01-02",
              account: "Assets:Cash",
              amount: { number: "1", currency: "USD" },
            },
          ] as DirectiveJson[];
        },
        expandPads: () => ({
          directives: [] as DirectiveJson[],
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => 2,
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

const FILES = {
  "main.beancount": "2026-01-01 open Assets:Cash USD\n",
};

const run = (query: string) =>
  queryLedgerFilesResult(FILES, "main.beancount", query);

describe("query accounts on #entries", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockEngine.directiveReads = 0;
    clearQueryLedgerCache();
  });

  it("widens a membership test to the entries the engine reads none for", async () => {
    mockEngine.answer = () => ({
      columns: ["type"],
      rows: [["open"], ["balance"]],
      errors: [],
    });
    mockEngine.names = ["type"];
    const result = await run(
      "SELECT type FROM #entries WHERE 'Assets:Cash' IN accounts",
    );
    expect(mockRan).toEqual([
      "SELECT type FROM #entries WHERE ('Assets:Cash' IN accounts OR id IN (0, 1))",
    ]);
    expect(result.rows).toEqual([["open"], ["balance"]]);
  });

  it("fills a plain column under the name the query wrote, without the hidden id", async () => {
    mockEngine.answer = () => ({
      columns: ["type", "accounts", "id"],
      rows: [
        ["open", [], 0],
        ["balance", [], 1],
      ],
      errors: [],
    });
    mockEngine.names = ["type", "accounts"];
    const result = await run("SELECT type, accounts FROM #entries");
    expect(mockRan).toEqual(["SELECT type, accounts, id FROM #entries"]);
    expect(result.columns).toEqual(["type", "accounts"]);
    expect(result.rows).toEqual([
      ["open", ["Assets:Cash"]],
      ["balance", ["Assets:Cash"]],
    ]);
  });

  it("fills a * the engine runs as written", async () => {
    mockEngine.answer = () => ({
      columns: ["id", "type", "accounts"],
      rows: [[1, "balance", []]],
      errors: [],
    });
    const result = await run("SELECT * FROM #entries LIMIT 1");
    expect(mockRan).toEqual(["SELECT * FROM #entries LIMIT 1"]);
    expect(result.rows).toEqual([[1, "balance", ["Assets:Cash"]]]);
  });

  it("refuses a read it cannot answer before the query runs", async () => {
    const result = await run("SELECT length(accounts) FROM #entries");
    expect(mockRan).toEqual([]);
    expect(result.errors[0]?.message).toMatch(
      /^accounts on #entries is not supported here/,
    );
  });

  it("refuses 2nd+ ORDER BY ordinals targeting accounts or past the visible width (w31-routine/589)", async () => {
    for (const query of [
      "SELECT date, accounts FROM #entries ORDER BY date, 3 LIMIT 4",
      "SELECT date, accounts FROM #entries WHERE date = 2026-01-01 ORDER BY date, 2",
    ]) {
      mockRan.length = 0;
      const result = await run(query);
      expect(mockRan).toEqual([]);
      expect(result.errors[0]?.message).toMatch(
        /^accounts on #entries is not supported here/,
      );
    }
  });

  it("answers and fills accounts when a 2nd ORDER BY ordinal names a safe column (w31-routine/589)", async () => {
    mockEngine.answer = () => ({
      columns: ["date", "accounts", "id"],
      rows: [
        ["2026-01-01", [], 0],
        ["2026-01-02", [], 1],
      ],
      errors: [],
    });
    mockEngine.names = ["date", "accounts"];
    const result = await run(
      "SELECT date, accounts FROM #entries ORDER BY date, 1",
    );
    expect(mockRan).toEqual([
      "SELECT date, accounts, id FROM #entries ORDER BY date, 1",
    ]);
    expect(result.columns).toEqual(["date", "accounts"]);
    expect(result.rows).toEqual([
      ["2026-01-01", ["Assets:Cash"]],
      ["2026-01-02", ["Assets:Cash"]],
    ]);
  });

  it("leaves a query that keeps only transactions alone", async () => {
    mockEngine.answer = () => ({ columns: ["n"], rows: [[2]], errors: [] });
    const query =
      "SELECT length(accounts) AS n FROM #entries WHERE type = 'transaction'";
    await run(query);
    expect(mockRan).toEqual([query]);
    expect(mockEngine.directiveReads).toBe(0);
  });
});
