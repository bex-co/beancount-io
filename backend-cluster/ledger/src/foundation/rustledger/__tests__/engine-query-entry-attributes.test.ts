import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/631): the engine reads a posting's `entry.accounts`
 * as its `accounts`, under the column name the query wrote, and refuses an
 * attribute stock's transaction lacks before the query runs. The live answers
 * are pinned against stock beanquery by the BQL oracle in `verify:rustledger`.
 * Here the loader is stubbed and records what it runs and what it names.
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
    // The empty-ledger run that names the columns: `entry.accounts` as written.
    query: (_source: string, text: string) => {
      mockNamed.push(text);
      return {
        columns: text.includes("entry.accounts")
          ? ["account", "entry.accounts"]
          : ["account", "accounts"],
        rows: [],
        errors: [],
      };
    },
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

describe("query entry.<name> on a posting", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockNamed.length = 0;
    clearQueryLedgerCache();
  });

  it("runs entry.accounts as accounts in every clause", async () => {
    mockEngine.answer = () => ({ columns: ["n"], rows: [[2]], errors: [] });
    const result = await run(
      "SELECT count(*) AS n FROM postings WHERE 'Assets:Cash' IN entry.accounts",
    );
    expect(mockRan[0]).toBe(
      "SELECT count(*) AS n FROM postings WHERE 'Assets:Cash' IN accounts",
    );
    expect(mockRan.join("\n")).not.toContain("entry.accounts");
    expect(result.rows).toEqual([[2]]);
  });

  it("names the column as the query wrote it", async () => {
    const cells = [["Assets:Cash", ["Assets:Cash", "Expenses:Coffee"]]];
    mockEngine.answer = () => ({
      columns: ["account", "accounts"],
      rows: cells,
      errors: [],
    });
    const result = await run("SELECT account, entry.accounts FROM postings");
    expect(mockRan).toEqual(["SELECT account, accounts FROM postings"]);
    expect(mockNamed).toContain("SELECT account, entry.accounts FROM postings");
    expect(result.columns).toEqual(["account", "entry.accounts"]);
    expect(result.rows).toEqual(cells);
  });

  it.each([
    "SELECT entry.bogus FROM postings",
    "SELECT date FROM postings WHERE entry.type = 'transaction'",
    "SELECT date, count(*) GROUP BY date, entry.filename",
    "SELECT date ORDER BY entry.lineno",
    "SELECT date, count(*) GROUP BY date HAVING entry.postings IS NULL",
    "SELECT * FROM (SELECT entry.location FROM postings)",
  ])("refuses %p before it runs", async (query) => {
    const result = await run(query);
    expect(mockRan).toEqual([]);
    expect(result.rows).toEqual([]);
    expect(result.errors[0]?.message).toMatch(
      /^structured type has no attribute "\w+": entry, the posting's transaction, has meta, date, flag, payee, narration, tags, links and accounts/,
    );
  });

  it("runs the attributes the engine reads as written", async () => {
    mockEngine.answer = () => ({
      columns: ["entry.date", "entry.payee"],
      rows: [["2026-01-02", "Cafe"]],
      errors: [],
    });
    const query = "SELECT entry.date, entry.payee FROM postings";
    const result = await run(query);
    expect(mockRan).toEqual([query]);
    expect(mockNamed).not.toContain(query);
    expect(result.columns).toEqual(["entry.date", "entry.payee"]);
  });
});
