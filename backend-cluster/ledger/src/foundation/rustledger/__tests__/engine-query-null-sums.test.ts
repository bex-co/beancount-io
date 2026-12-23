import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/652): a `sum()` whose values can all read NULL
 * runs as `coalesce(sum(x), <zero>)`, beside every other rewrite, under the
 * column names of the query as written, and in the text the query runs
 * again with after another failure; a sum that cannot read NULL stays as
 * written. The live answers are pinned against stock beanquery by the BQL
 * oracle in `verify:rustledger`. Here the loader is stubbed and records what
 * it runs and what it names.
 */
const mockRan: string[] = [];
const mockNamed: string[] = [];
const mockEngine: {
  answer: (text: string) => QueryResult;
  name: (text: string) => string[];
} = {
  answer: () => ({ columns: [], rows: [], errors: [] }),
  name: () => [],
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
      return { columns: mockEngine.name(text), rows: [], errors: [] };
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

/** The engine's refusal of a minus of NULL, which the query runs again from. */
const NEGATION =
  "Query execution error: type error: negation requires numeric value";

describe("query null sums", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockNamed.length = 0;
    mockEngine.answer = () => ({ columns: [], rows: [], errors: [] });
    mockEngine.name = () => [];
    clearQueryLedgerCache();
  });

  it("runs a sum of NULLs with its zero under the names the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: ["account", "coalesce(sum(cost_number), sum(0))"],
      rows: [["Assets:Cash", "0"]],
      errors: [],
    });
    mockEngine.name = () => ["account", "sum(cost_number)"];
    const query =
      "SELECT account, sum(cost_number) GROUP BY account HAVING sum(cost_number) = 0";
    const result = await run(query);
    expect(mockRan).toEqual([
      "SELECT account, coalesce(sum(cost_number), sum(0)) GROUP BY account HAVING coalesce(sum(cost_number), sum(0)) = 0",
    ]);
    expect(mockNamed).toEqual([query]);
    expect(result.errors).toEqual([]);
    expect(result.columns).toEqual(["account", "sum(cost_number)"]);
    expect(result.rows).toEqual([["Assets:Cash", "0"]]);
  });

  it("runs a sum of amounts with an empty inventory for its zero", async () => {
    await run("SELECT account, sum(price) AS p GROUP BY account");
    expect(mockRan).toEqual([
      "SELECT account, coalesce(sum(price), sum(convert(0.0, 'USD'))) AS p GROUP BY account",
    ]);
  });

  it("keeps a sum that cannot read NULL as written", async () => {
    const query = "SELECT account, sum(position), sum(number) GROUP BY account";
    await run(query);
    expect(mockRan).toEqual([query]);
    expect(mockNamed).toEqual([]);
  });

  it("keeps the zero in the text the query runs again with after another failure", async () => {
    mockEngine.answer = (text) =>
      text.includes("grepn(")
        ? failure("type error: something else")
        : { columns: ["p", "s"], rows: [["A", "0"]], errors: [] };
    const result = await run(
      "SELECT parent(account) AS p, sum(cost_number) AS s GROUP BY p",
    );
    expect(mockRan).toEqual([
      `SELECT grepn('${STOCK_PARENT_PATTERN}', account, 1) AS p, coalesce(sum(cost_number), sum(0)) AS s GROUP BY p`,
      "SELECT parent(account) AS p, coalesce(sum(cost_number), sum(0)) AS s GROUP BY p",
    ]);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([["A", "0"]]);
  });

  it("keeps the zero when a minus inside the sum runs again as neg()", async () => {
    mockEngine.answer = (text) =>
      /\(-/.test(text)
        ? failure(NEGATION)
        : { columns: ["n"], rows: [["0"]], errors: [] };
    const result = await run("SELECT sum(-cost_number) AS n");
    expect(mockRan).toEqual([
      "SELECT coalesce(sum(-cost_number), sum(0)) AS n",
      "SELECT coalesce(sum(neg(cost_number)), sum(0)) AS n",
    ]);
    expect(result.rows).toEqual([["0"]]);
  });
});
