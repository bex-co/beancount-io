import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/651): a text the engine refuses for a minus runs
 * again with each minus as `neg()`, keeping every other rewrite, under the
 * column names of the query as written, and in the text the query runs
 * again with after another failure; a text it answers keeps its minus. The
 * live answers are pinned against stock beanquery by the BQL oracle in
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

const run = (query: string) =>
  queryLedgerFilesResult(FILES, "main.beancount", query);

const failure = (message: string): QueryResult =>
  ({
    columns: [],
    rows: [],
    errors: [{ message, severity: "error" }],
  }) as unknown as QueryResult;

const NEGATION =
  "Query execution error: type error: negation requires numeric value";

/** The engine as it reads a minus: refused unless each one is `neg()`. */
const refusingMinus =
  (answered: QueryResult) =>
  (text: string): QueryResult =>
    /(^|[\s(,])-[a-z(]/i.test(text) ? failure(NEGATION) : answered;

describe("query null negation", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockNamed.length = 0;
    mockEngine.name = () => [];
    clearQueryLedgerCache();
  });

  it("runs a text refused for a minus again with neg() under the names the query wrote", async () => {
    mockEngine.answer = refusingMinus({
      columns: ["date", "neg(cost_number)"],
      rows: [["2026-01-02", null]],
      errors: [],
    });
    mockEngine.name = () => ["date", "-cost_number"];
    const query = "SELECT date, -cost_number";
    const result = await run(query);
    expect(mockRan).toEqual([query, "SELECT date, neg(cost_number)"]);
    expect(mockNamed).toEqual([query]);
    expect(result.errors).toEqual([]);
    expect(result.columns).toEqual(["date", "-cost_number"]);
    expect(result.rows).toEqual([["2026-01-02", null]]);
  });

  it("runs a text refused in HAVING again", async () => {
    mockEngine.answer = (text) =>
      text.includes("neg(")
        ? { columns: ["account"], rows: [["Assets:Broker"]], errors: [] }
        : failure(
            "Query execution error: type error: Cannot negate non-numeric value",
          );
    const query =
      "SELECT account GROUP BY account HAVING -max(cost_number) < 0";
    const result = await run(query);
    expect(mockRan).toEqual([
      query,
      "SELECT account GROUP BY account HAVING neg(max(cost_number)) < 0",
    ]);
    expect(result.rows).toEqual([["Assets:Broker"]]);
  });

  it("keeps a minus the engine answers as written", async () => {
    mockEngine.answer = () => ({ columns: ["s"], rows: [], errors: [] });
    const query =
      "SELECT account, sum(number) AS s GROUP BY account HAVING -s > 0";
    await run(query);
    expect(mockRan).toEqual([query]);
    expect(mockNamed).toEqual([]);
  });

  it("keeps the other rewrites when it runs again", async () => {
    mockEngine.answer = refusingMinus({
      columns: ["r", "n"],
      rows: [],
      errors: [],
    });
    await run("SELECT root(account, -1) AS r, -cost_number AS n");
    expect(mockRan).toEqual([
      "SELECT coalesce(parent(account), grep('^', account)) AS r, -cost_number AS n",
      "SELECT coalesce(parent(account), grep('^', account)) AS r, neg(cost_number) AS n",
    ]);
  });

  it("runs again with neg() in the text the query runs again with after another failure", async () => {
    mockEngine.answer = (text) =>
      text.includes("grepn(")
        ? failure("type error: something else")
        : refusingMinus({
            columns: ["p", "n"],
            rows: [["A", null]],
            errors: [],
          })(text);
    const result = await run("SELECT parent(account) AS p, -cost_number AS n");
    expect(mockRan).toEqual([
      `SELECT grepn('${STOCK_PARENT_PATTERN}', account, 1) AS p, -cost_number AS n`,
      "SELECT parent(account) AS p, -cost_number AS n",
      "SELECT parent(account) AS p, neg(cost_number) AS n",
    ]);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([["A", null]]);
  });

  it("reports the refusal of the text it ran again", async () => {
    mockEngine.answer = (text) =>
      text.includes("neg(")
        ? failure("Query execution error: type error: UPPER expects a string")
        : failure(NEGATION);
    const result = await run("SELECT -cost_number, upper(number)");
    expect(mockRan).toEqual([
      "SELECT -cost_number, upper(number)",
      "SELECT neg(cost_number), upper(number)",
    ]);
    expect(result.errors[0]?.message).toBe(
      "Query execution error: type error: UPPER expects a string",
    );
  });

  it("keeps the engine's refusal of a minus it cannot rewrite", async () => {
    mockEngine.answer = () => failure(NEGATION);
    const result = await run("SELECT -TRUE");
    expect(mockRan).toEqual(["SELECT -TRUE"]);
    expect(result.errors[0]?.message).toBe(NEGATION);
  });
});
