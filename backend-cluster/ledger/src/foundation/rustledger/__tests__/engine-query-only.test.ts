import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/254): the engine runs `only(c, x)` with stock's zero
 * filled in, where it reads NULL for an inventory that holds none of `c`. A
 * rewritten query that fails (`only()` of one posting's position, which
 * `filter_currency()` does not take) runs again as written. The live answers
 * are pinned against stock beanquery by the BQL oracle in
 * `verify:rustledger`. Here the loader is stubbed and records what it runs.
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

describe("query only()", () => {
  beforeEach(() => {
    mockRan.length = 0;
    clearQueryLedgerCache();
  });

  it("fills a zero sum with the amount stock reads, under the names the query wrote", async () => {
    const query =
      "SELECT account, only('USD', units(sum(position))) GROUP BY account";
    const zero = { number: "0", currency: "USD" };
    mockEngine.answer = () => ({
      columns: ["account", "coalesce(…)"],
      rows: [["Liabilities:CreditCard:Visa", zero]],
      errors: [],
    });
    mockEngine.names = ["account", "only('USD', units(sum(position)))"];
    const result = await run(query);
    expect(mockRan).toEqual([
      "SELECT account, coalesce(only('USD', units(sum(position))), convert(filter_currency(units(sum(position)), 'USD'), 'USD')) GROUP BY account",
    ]);
    expect(result.columns).toEqual([
      "account",
      "only('USD', units(sum(position)))",
    ]);
    expect(result.rows).toEqual([["Liabilities:CreditCard:Visa", zero]]);
  });

  it("keeps a NULL currency NULL", async () => {
    mockEngine.answer = () => ({ columns: ["b"], rows: [], errors: [] });
    mockEngine.names = ["b"];
    await run("SELECT only(cost_currency, balance) AS b");
    expect(mockRan).toEqual([
      "SELECT coalesce(only(cost_currency, balance), only(cost_currency, convert(filter_currency(balance, coalesce(cost_currency, '')), coalesce(cost_currency, '')))) AS b",
    ]);
  });

  it("runs a query the rewrite breaks again as written", async () => {
    const query = "SELECT only('USD', position) AS a";
    const answer = {
      columns: ["a"],
      rows: [[{ number: "1000", currency: "USD" }]],
      errors: [],
    };
    mockEngine.answer = (text) =>
      text === query
        ? answer
        : {
            columns: [],
            rows: [],
            errors: [
              {
                message:
                  "Query execution error: type error: FILTER_CURRENCY expects (inventory, string)",
                severity: "error",
              } as QueryResult["errors"][number],
            ],
          };
    const result = await run(query);
    expect(mockRan).toEqual([
      "SELECT coalesce(only('USD', position), convert(filter_currency(position, 'USD'), 'USD')) AS a",
      query,
    ]);
    expect(result.rows).toEqual(answer.rows);
  });
});
