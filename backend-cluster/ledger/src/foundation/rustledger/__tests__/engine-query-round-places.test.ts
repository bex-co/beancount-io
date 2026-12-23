import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/653): a `round(x, n)` of a decimal runs as
 * `round(0.0000000000000000000000000000 + x, n)`, beside every other
 * rewrite, under the column names of the query as written, and in the text
 * the query runs again with after another failure; a round of an integer
 * stays as written. The live answers are pinned against stock beanquery by
 * the BQL oracle in `verify:rustledger`. Here the loader is stubbed and
 * records what it runs and what it names.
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

const Z = "0.0000000000000000000000000000 + ";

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

describe("query round places", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockNamed.length = 0;
    mockEngine.answer = () => ({ columns: [], rows: [], errors: [] });
    mockEngine.name = () => [];
    clearQueryLedgerCache();
  });

  it("runs a round of a decimal at stock's places under the names the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: [`round(${Z}number, 2)`],
      rows: [["12.50"]],
      errors: [],
    });
    mockEngine.name = () => ["round(number, 2)"];
    const query = "SELECT round(number, 2) ORDER BY round(number, 2)";
    const result = await run(query);
    expect(mockRan).toEqual([
      `SELECT round(${Z}number, 2) ORDER BY round(${Z}number, 2)`,
    ]);
    expect(mockNamed).toEqual([query]);
    expect(result.errors).toEqual([]);
    expect(result.columns).toEqual(["round(number, 2)"]);
    expect(result.rows).toEqual([["12.50"]]);
  });

  it("keeps a round of an integer as written", async () => {
    const query = "SELECT round(year, 2), round(number, 0), round(number)";
    await run(query);
    expect(mockRan).toEqual([query]);
    expect(mockNamed).toEqual([]);
  });

  it("pads beside the integer places and the zero of a sum of NULLs", async () => {
    await run("SELECT sum(round(cost_number, 3 - 1)) AS s");
    expect(mockRan).toEqual([
      `SELECT coalesce(sum(round(${Z}cost_number, int(3 - 1))), sum(0)) AS s`,
    ]);
  });

  it("keeps the places in the text the query runs again with after another failure", async () => {
    mockEngine.answer = (text) =>
      text.includes("grepn(")
        ? failure("type error: something else")
        : { columns: ["p", "r"], rows: [["A", "12.50"]], errors: [] };
    const result = await run(
      "SELECT parent(account) AS p, round(number, 2) AS r",
    );
    expect(mockRan).toEqual([
      `SELECT grepn('${STOCK_PARENT_PATTERN}', account, 1) AS p, round(${Z}number, 2) AS r`,
      `SELECT parent(account) AS p, round(${Z}number, 2) AS r`,
    ]);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([["A", "12.50"]]);
  });

  it("keeps the places when a minus inside the round runs again as neg()", async () => {
    mockEngine.answer = (text) =>
      /\+ -/.test(text)
        ? failure(NEGATION)
        : { columns: ["r"], rows: [[null]], errors: [] };
    const result = await run("SELECT round(-cost_number, 3) AS r");
    expect(mockRan).toEqual([
      `SELECT round(${Z}-cost_number, 3) AS r`,
      `SELECT round(${Z}neg(cost_number), 3) AS r`,
    ]);
    expect(result.rows).toEqual([[null]]);
  });
});
