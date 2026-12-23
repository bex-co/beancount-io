import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/654): a product or remainder of a decimal runs
 * with a zero at stock's places added, beside every other rewrite, under the
 * column names of the query as written, and in the text the query runs again
 * with after another failure; an integer product stays as written. The live
 * answers are pinned against stock beanquery by the BQL oracle in
 * `verify:rustledger`. Here the loader is stubbed and records what it runs
 * and what it names.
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
const N = "(number - number)";
const C = "(cost_number - cost_number)";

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

describe("query zero products", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockNamed.length = 0;
    mockEngine.answer = () => ({ columns: [], rows: [], errors: [] });
    mockEngine.name = () => [];
    clearQueryLedgerCache();
  });

  it("runs a product of a decimal with its zero under the names the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: [`(number * 2 + ${N})`, "r"],
      rows: [["0.00", "0.000"]],
      errors: [],
    });
    mockEngine.name = () => ["number * 2", "r"];
    const query = "SELECT number * 2, 0.000 % 2 AS r ORDER BY number * 2";
    const result = await run(query);
    expect(mockRan).toEqual([
      `SELECT (number * 2 + ${N}), (0.000 % 2 + 0.000) AS r ORDER BY number * 2`,
    ]);
    expect(mockNamed).toEqual([query]);
    expect(result.errors).toEqual([]);
    expect(result.columns).toEqual(["number * 2", "r"]);
    expect(result.rows).toEqual([["0.00", "0.000"]]);
  });

  it("keeps an integer product as written", async () => {
    const query = "SELECT year * 2, count(*) * 2, number / 2";
    await run(query);
    expect(mockRan).toEqual([query]);
    expect(mockNamed).toEqual([]);
  });

  it("adds the zero beside round places and under the zero of a sum of NULLs", async () => {
    await run(
      "SELECT round(number * 0, 2) AS r, round(number, 2) * 0 AS p, sum(cost_number * 2) AS s",
    );
    expect(mockRan).toEqual([
      `SELECT round(${Z}number * 0, 2) AS r, (round(${Z}number, 2) * 0 + (round(${Z}number, 2) - round(${Z}number, 2))) AS p, coalesce(sum((cost_number * 2 + ${C})), sum(0)) AS s`,
    ]);
  });

  it("keeps the zero in the text the query runs again with after another failure", async () => {
    mockEngine.answer = (text) =>
      text.includes("grepn(")
        ? failure("type error: something else")
        : { columns: ["p", "d"], rows: [["A", "0.00"]], errors: [] };
    const result = await run("SELECT parent(account) AS p, number * 2 AS d");
    expect(mockRan).toEqual([
      `SELECT grepn('${STOCK_PARENT_PATTERN}', account, 1) AS p, (number * 2 + ${N}) AS d`,
      `SELECT parent(account) AS p, (number * 2 + ${N}) AS d`,
    ]);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([["A", "0.00"]]);
  });

  it("keeps the zero when a minus in the product runs again as neg()", async () => {
    mockEngine.answer = (text) =>
      /\(-cost_number/.test(text)
        ? failure(NEGATION)
        : { columns: ["d"], rows: [[null]], errors: [] };
    const result = await run("SELECT -cost_number * 2 AS d");
    expect(mockRan).toEqual([
      `SELECT (-cost_number * 2 + ${C}) AS d`,
      `SELECT (neg(cost_number) * 2 + ${C}) AS d`,
    ]);
    expect(result.rows).toEqual([[null]]);
  });
});
