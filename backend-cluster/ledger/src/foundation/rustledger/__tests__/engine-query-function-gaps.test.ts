import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/328): the engine's query path answers the stock
 * `date_part` fields and `date_trunc` units, `getitem(open_meta(account),
 * key)` and `has_account()` on `#entries` under the names the query wrote,
 * runs the query again as written when the rewritten one fails, and refuses
 * `repr()`, a three-argument `getitem()` and a one-argument `open_meta()`
 * before anything runs. The live answers are pinned against stock beanquery
 * by the BQL oracle in `verify:rustledger`. Here the loader is stubbed and
 * records what it runs.
 */
const mockRan: string[] = [];
// One row by default: a query that answers none is probed again for an
// unresolved name (unresolved-name-guard.ts), which these tests do not read.
const oneRow = (): QueryResult => ({ columns: ["c"], rows: [[1]], errors: [] });
const mockEngine: {
  answer: (text: string) => QueryResult;
  names: string[];
} = {
  answer: oneRow,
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
        getDirectives: () =>
          [
            {
              type: "open",
              date: "2026-01-01",
              account: "Assets:Cash",
              currencies: ["USD"],
            },
            {
              type: "open",
              date: "2026-01-01",
              account: "Assets:Bank",
              currencies: ["USD"],
            },
          ] as DirectiveJson[],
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

const failing = (): QueryResult => ({
  columns: [],
  rows: [],
  errors: [
    {
      message: "Query execution error: type error",
      severity: "error",
    } as QueryResult["errors"][number],
  ],
});

describe("query the stock forms the engine has no function or field for", () => {
  beforeEach(() => {
    mockRan.length = 0;
    clearQueryLedgerCache();
    mockEngine.answer = oneRow;
    mockEngine.names = [];
  });

  it("runs a date_part field and a date_trunc unit from the engine's parts, under the names the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: ["int(year(date) / 10)", "t"],
      rows: [[202, "2001-01-01"]],
      errors: [],
    });
    mockEngine.names = ["date_part('decade', date)", "t"];
    const result = await run(
      "SELECT date_part('decade', date), date_trunc('century', date) AS t",
    );
    expect(mockRan).toEqual([
      "SELECT int(year(date) / 10), date(year(date) - (year(date) - 1) % 100, 1, 1) AS t",
    ]);
    expect(result.columns).toEqual(["date_part('decade', date)", "t"]);
    expect(result.rows).toEqual([[202, "2001-01-01"]]);
  });

  it("runs getitem(open_meta(account), key) as open_meta(account, key)", async () => {
    await run("SELECT getitem(open_meta(account), 'institution')");
    expect(mockRan).toEqual(["SELECT open_meta(account, 'institution')"]);
  });

  it("runs has_account() on #entries over accounts and the matching other entries' ids", async () => {
    mockEngine.answer = (text) =>
      text.startsWith("SELECT 'Assets:")
        ? { columns: [], rows: [[true, false]], errors: [] }
        : oneRow();
    await run("SELECT date FROM #entries WHERE has_account('cash')");
    expect(mockRan).toEqual([
      "SELECT 'Assets:Cash' ~ 'cash', 'Assets:Bank' ~ 'cash' FROM #entries LIMIT 1",
      "SELECT date FROM #entries WHERE (findfirst('cash', accounts) IS NOT NULL OR id IN (0))",
    ]);
  });

  it("anchors the findfirst() the user wrote, not the one has_account() runs as", async () => {
    await run(
      "SELECT findfirst('Assets', accounts), has_account('Assets') FROM #entries WHERE type = 'transaction'",
    );
    expect(mockRan).toEqual([
      "SELECT findfirst('(?-i)^(?:Assets)', accounts), (findfirst('Assets', accounts) IS NOT NULL) FROM #entries WHERE type = 'transaction'",
    ]);
  });

  it("runs the query again as written when the rewritten one fails", async () => {
    mockEngine.answer = failing;
    const result = await run("SELECT date_part('isodow', narration)");
    expect(mockRan).toEqual([
      "SELECT int(date_part('dow', narration) + 1)",
      "SELECT date_part('isodow', narration)",
    ]);
    expect(result.errors[0]?.message).toBe("Query execution error: type error");
  });

  it("refuses repr(), getitem() with a default and open_meta() with no key before anything runs", async () => {
    for (const [query, words] of [
      ["SELECT repr(narration)", "Use str(x)"],
      [
        "SELECT getitem(commodity_meta(currency), 'name', 'none')",
        "coalesce(getitem(dict, key), default)",
      ],
      ["SELECT open_meta(account)", "open_meta(account, 'key')"],
    ] as const) {
      const result = await run(query);
      expect(result.errors[0]?.message).toContain(words);
    }
    expect(mockRan).toEqual([]);
  });

  it("runs the engine's own fields and the postings table's has_account() as written", async () => {
    const query =
      "SELECT date_part('year', date), date_trunc('month', date) WHERE has_account('Cash')";
    await run(query);
    expect(mockRan).toEqual([query]);
  });
});
