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
const mockNamed: string[] = [];
const mockEngine: {
  answer: (text: string) => QueryResult;
  names: string[];
  directives: DirectiveJson[];
} = {
  answer: () => ({ columns: [], rows: [], errors: [] }),
  names: [],
  directives: [],
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => mockEngine.directives,
        expandPads: () => ({
          directives: [] as DirectiveJson[],
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => mockEngine.directives.length,
        query: (text: string) => {
          mockRan.push(text);
          return mockEngine.answer(text);
        },
        free: () => undefined,
      }),
    },
    query: (_source: string, text: string) => {
      mockNamed.push(text);
      return { columns: mockEngine.names, rows: [], errors: [] };
    },
  }),
}));

import { STOCK_COST_LABEL } from "@/foundation/rustledger/cost-label-column";
import {
  clearQueryLedgerCache,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { withStockParentLeaf } from "@/foundation/rustledger/parent-leaf-functions";
import { withStockGroupKeys } from "@/foundation/rustledger/stock-group-keys";

const FILES = {
  "main.beancount": "2026-01-01 open Assets:Cash USD\n",
};

const run = (query: string) =>
  queryLedgerFilesResult(FILES, "main.beancount", query);

const transaction = (...accounts: string[]) =>
  ({
    type: "transaction",
    date: "2026-01-05",
    flag: "*",
    tags: [],
    links: [],
    postings: accounts.map((account) => ({ account })),
  }) as unknown as DirectiveJson;

const openDirective = (account: string) =>
  ({
    type: "open",
    date: "2026-01-01",
    account,
  }) as unknown as DirectiveJson;

const err = (message: string): QueryResult => ({
  columns: [],
  rows: [],
  errors: [{ message, severity: "error" } as QueryResult["errors"][number]],
});

describe("query only()", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockNamed.length = 0;
    mockEngine.names = [];
    mockEngine.directives = [];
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
    expect(mockNamed).toEqual([]);
  });

  it("retries without only() while keeping date_part() on empty-group FROM #postings (#902)", async () => {
    const query =
      "SELECT date_part('decade', max(date)), only('USD', units(sum(position))) FROM #postings WHERE account = 'Assets:DoesNotExist'";
    const withoutOnly =
      "SELECT int(year(max(date)) / 10), only('USD', units(sum(position))) FROM #postings WHERE account = 'Assets:DoesNotExist'";
    const withOnly =
      "SELECT int(year(max(date)) / 10), coalesce(only('USD', units(sum(position))), convert(filter_currency(units(sum(position)), 'USD'), 'USD')) FROM #postings WHERE account = 'Assets:DoesNotExist'";
    mockEngine.answer = (text) => {
      if (text.includes("OR TRUE LIMIT 1")) {
        return {
          columns: ["int(year(max(date)) / 10)", "coalesce(…)"],
          rows: [[202, { number: "0", currency: "USD" }]],
          errors: [],
        };
      }
      if (text === withOnly) {
        return err(
          "Query execution error: type error: CONVERT: second argument evaluated to NULL; expected a currency string (this often means an aggregate expression couldn't evaluate against an empty group — see issue #902)",
        );
      }
      if (text === withoutOnly) {
        return {
          columns: [
            "int(year(max(date)) / 10)",
            "only('USD', units(sum(position)))",
          ],
          rows: [[null, null]],
          errors: [],
        };
      }
      return err(
        "Query execution error: type error: DATE_PART: first argument must be a string",
      );
    };
    const result = await run(query);
    expect(mockRan.slice(0, 2)).toEqual([withOnly, withoutOnly]);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([[null, null]]);
  });

  it("retries without only() while keeping findfirst(), parent(), cost_label, date_part() and original column names", async () => {
    const query =
      "SELECT findfirst('Slate', other_accounts), parent('Assets'), cost_label, date_part('isodow', date), only('USD', position) FROM #postings";
    const withoutOnly = `SELECT findfirst('(?-i)^(?:Slate)', other_accounts), ${withStockParentLeaf("parent('Assets')")}, ${STOCK_COST_LABEL} AS cost_label, int(date_part('dow', date) + 1), only('USD', position) FROM #postings`;
    const withOnly = `SELECT findfirst('(?-i)^(?:Slate)', other_accounts), ${withStockParentLeaf("parent('Assets')")}, ${STOCK_COST_LABEL} AS cost_label, int(date_part('dow', date) + 1), coalesce(only('USD', position), convert(filter_currency(position, 'USD'), 'USD')) FROM #postings`;
    const amount = { number: "6.12", currency: "USD" };
    mockEngine.names = [
      "findfirst('Slate', other_accounts)",
      "parent('Assets')",
      "cost_label",
      "date_part('isodow', date)",
      "only('USD', position)",
    ];
    mockEngine.answer = (text) =>
      text === withoutOnly
        ? {
            columns: [
              "findfirst('(?-i)^(?:Slate)', other_accounts)",
              "grepn(…)",
              "cost_label",
              "int(…)",
              "only('USD', position)",
            ],
            rows: [[null, "", "", 4, amount]],
            errors: [],
          }
        : err(
            "Query execution error: type error: FILTER_CURRENCY expects (inventory, string)",
          );
    const result = await run(query);
    expect(mockRan).toEqual([withOnly, withoutOnly]);
    expect(mockNamed).toEqual([query]);
    expect(result.columns).toEqual(mockEngine.names);
    expect(result.rows).toEqual([[null, "", "", 4, amount]]);
  });

  it("keeps withStockGroupKeys hidden sort-key stripping in finish() on the without-only retry", async () => {
    const query =
      "SELECT DISTINCT units(position) WHERE number(only('USD', position)) > 0 ORDER BY units(position)";
    const withoutOnly = withStockGroupKeys(query).query;
    const withOnly = withoutOnly.replace(
      "only('USD', position)",
      "coalesce(only('USD', position), convert(filter_currency(position, 'USD'), 'USD'))",
    );
    const amount = { number: "10", currency: "USD" };
    mockEngine.names = ["units(position)"];
    mockEngine.answer = (text) =>
      text === withoutOnly
        ? {
            columns: [
              "units(position)",
              "currency(units(position))",
              "number(units(position))",
            ],
            rows: [[amount, "USD", 10]],
            errors: [],
          }
        : err(
            "Query execution error: type error: FILTER_CURRENCY expects (inventory, string)",
          );
    const result = await run(query);
    expect(mockRan).toEqual([withOnly, withoutOnly]);
    expect(mockNamed).toEqual([query]);
    expect(result.columns).toEqual(["units(position)"]);
    expect(result.rows).toEqual([[amount]]);
  });

  it("keeps withStockOtherAccounts and withStockHasAccount on the without-only retry", async () => {
    mockEngine.directives = [
      openDirective("Assets:Broker"),
      transaction("Assets:Broker", "Assets:Bank"),
      transaction("Assets:Broker", "Assets:Broker"),
    ];
    const query =
      "SELECT length(other_accounts), only('USD', position) WHERE account = 'Assets:Broker'";
    const withoutOnly =
      "SELECT int(length(other_accounts) + 1 * int(coalesce((1 / int(account != 'Assets:Broker')) = 0, str(id) ~ '^2$'))), only('USD', position) WHERE account = 'Assets:Broker'";
    const withOnly =
      "SELECT int(length(other_accounts) + 1 * int(coalesce((1 / int(account != 'Assets:Broker')) = 0, str(id) ~ '^2$'))), coalesce(only('USD', position), convert(filter_currency(position, 'USD'), 'USD')) WHERE account = 'Assets:Broker'";
    const amount = { number: "10", currency: "USD" };
    mockEngine.names = ["length(other_accounts)", "only('USD', position)"];
    mockEngine.answer = (text) =>
      text === withoutOnly
        ? {
            columns: ["int(…)", "only('USD', position)"],
            rows: [[1, amount]],
            errors: [],
          }
        : err(
            "Query execution error: type error: FILTER_CURRENCY expects (inventory, string)",
          );
    const result = await run(query);
    expect(mockRan).toEqual([withOnly, withoutOnly]);
    expect(result.columns).toEqual([
      "length(other_accounts)",
      "only('USD', position)",
    ]);
    expect(result.rows).toEqual([[1, amount]]);

    mockRan.length = 0;
    mockNamed.length = 0;
    const entriesQuery =
      "SELECT date, only('USD', narration) FROM #entries WHERE has_account('Broker')";
    const entriesWithoutOnly =
      "SELECT date, only('USD', narration) FROM #entries WHERE (findfirst('Broker', accounts) IS NOT NULL OR id IN (0))";
    const entriesWithOnly =
      "SELECT date, coalesce(only('USD', narration), convert(filter_currency(narration, 'USD'), 'USD')) FROM #entries WHERE (findfirst('Broker', accounts) IS NOT NULL OR id IN (0))";
    mockEngine.names = ["date", "only('USD', narration)"];
    mockEngine.answer = (text) => {
      if (text.startsWith("SELECT 'Assets:Broker' ~ 'Broker'")) {
        return { columns: ["m"], rows: [[true]], errors: [] };
      }
      if (text === entriesWithoutOnly) {
        return {
          columns: ["date", "only('USD', narration)"],
          rows: [["2026-01-01", null]],
          errors: [],
        };
      }
      return err(
        "Query execution error: type error: FILTER_CURRENCY expects (inventory, string)",
      );
    };
    const entriesResult = await run(entriesQuery);
    expect(mockRan.slice(-2)).toEqual([entriesWithOnly, entriesWithoutOnly]);
    expect(entriesResult.rows).toEqual([["2026-01-01", null]]);
  });

  it("falls back to dates.query for the user's spelling when without-only also fails", async () => {
    const query = "SELECT findfirst('(', tags), only('USD', position)";
    const withoutOnly =
      "SELECT findfirst('(?-i)^(?:()', tags), only('USD', position)";
    const withOnly =
      "SELECT findfirst('(?-i)^(?:()', tags), coalesce(only('USD', position), convert(filter_currency(position, 'USD'), 'USD'))";
    mockEngine.answer = (text) =>
      err(`invalid regex: ${text === query ? "(" : "(?-i)^(?:("}`);
    const result = await run(query);
    expect(mockRan).toEqual([withOnly, withoutOnly, query]);
    expect(result.errors[0]?.message).toBe("invalid regex: (");
  });

  it("does not run dates.query a second time when without-only equals dates.query and fails", async () => {
    const query = "SELECT only('USD', missing_col)";
    const withOnly =
      "SELECT coalesce(only('USD', missing_col), convert(filter_currency(missing_col, 'USD'), 'USD'))";
    mockEngine.answer = () => err("column 'missing_col' not found");
    const result = await run(query);
    expect(mockRan).toEqual([withOnly, query]);
    expect(result.errors[0]?.message).toBe("column 'missing_col' not found");
  });
});
