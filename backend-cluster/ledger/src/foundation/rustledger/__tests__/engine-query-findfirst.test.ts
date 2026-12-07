import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/253): the engine runs `findfirst()` with a literal pattern
 * anchored and case-sensitive, as stock's `re.match` reads it. An invalid
 * pattern fails the rewritten query, which then runs again as written, so the
 * error quotes the user's pattern. The live answers are pinned against stock
 * beanquery by the BQL oracle in `verify:rustledger`. Here the loader is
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

const FILES = {
  "main.beancount": "2026-01-01 open Assets:Cash USD\n",
};

const run = (query: string) =>
  queryLedgerFilesResult(FILES, "main.beancount", query);

describe("query findfirst()", () => {
  beforeEach(() => {
    mockRan.length = 0;
    clearQueryLedgerCache();
  });

  it("runs a literal pattern anchored and case-sensitive, under the names the query wrote", async () => {
    const query =
      "SELECT findfirst('Income', other_accounts), count(*) AS n GROUP BY findfirst('Income', other_accounts)";
    mockEngine.answer = () => ({
      columns: ["findfirst('(?-i)^(?:Income)', other_accounts)", "n"],
      rows: [["Income:Salary", 2]],
      errors: [],
    });
    mockEngine.names = ["findfirst('Income', other_accounts)", "n"];
    const result = await run(query);
    expect(mockRan).toEqual([
      "SELECT findfirst('(?-i)^(?:Income)', other_accounts), count(*) AS n GROUP BY findfirst('(?-i)^(?:Income)', other_accounts)",
    ]);
    expect(result.columns).toEqual([
      "findfirst('Income', other_accounts)",
      "n",
    ]);
    expect(result.rows).toEqual([["Income:Salary", 2]]);
  });

  it("runs an invalid pattern again as written, for the user's error", async () => {
    const query = "SELECT findfirst('(', tags) AS f";
    mockEngine.answer = (text) => ({
      columns: [],
      rows: [],
      errors: [
        {
          message: `invalid regex: ${text === query ? "(" : "(?-i)^(?:()"}`,
          severity: "error",
        } as QueryResult["errors"][number],
      ],
    });
    const result = await run(query);
    expect(mockRan).toEqual([
      "SELECT findfirst('(?-i)^(?:()', tags) AS f",
      query,
    ]);
    expect(result.errors[0]?.message).toBe("invalid regex: (");
  });

  it("runs a pattern read from a column once, as written", async () => {
    mockEngine.answer = () => ({ columns: ["f"], rows: [], errors: [] });
    await run("SELECT findfirst(payee, other_accounts) AS f");
    expect(mockRan).toEqual(["SELECT findfirst(payee, other_accounts) AS f"]);
  });
});
