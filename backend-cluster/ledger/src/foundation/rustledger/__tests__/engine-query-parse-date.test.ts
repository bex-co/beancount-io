import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/327): the engine runs a one-argument `parse_date()` of a
 * short year as stock reads it, keeps that reading when another rewrite's
 * query fails and the query runs again as written, and refuses a literal
 * stock reads as no date before it runs. The live answers are pinned against
 * stock beanquery by the BQL oracle in `verify:rustledger`. Here the loader is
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
import { withStockParentLeaf } from "@/foundation/rustledger/parent-leaf-functions";

const FILES = {
  "main.beancount": "2026-01-01 open Assets:Cash USD\n",
};

const run = (query: string) =>
  queryLedgerFilesResult(FILES, "main.beancount", query);

const GUARD = (arg: string) =>
  `subst('^00', '~before-100~00', str(parse_date(${arg})))`;

describe("query parse_date()", () => {
  beforeEach(() => {
    mockRan.length = 0;
    clearQueryLedgerCache();
    mockEngine.answer = () => ({ columns: [], rows: [], errors: [] });
    mockEngine.names = [];
  });

  it("runs a short-year literal as stock's date, under the names the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: ["d"],
      rows: [["2025-12-31"]],
      errors: [],
    });
    mockEngine.names = ["d"];
    const result = await run(
      "SELECT parse_date('12/31/25') AS d WHERE date >= parse_date('1/1/16')",
    );
    expect(mockRan).toEqual([
      "SELECT parse_date('2025-12-31') AS d WHERE date >= parse_date('2016-01-01')",
    ]);
    expect(result.rows).toEqual([["2025-12-31"]]);
    // An unaliased call keeps the name the query wrote.
    mockRan.length = 0;
    mockEngine.answer = () => ({
      columns: ["parse_date('2003-01-02')"],
      rows: [["2003-01-02"]],
      errors: [],
    });
    mockEngine.names = ["parse_date('1/2/3')"];
    const named = await run("SELECT parse_date('1/2/3')");
    expect(mockRan).toEqual(["SELECT parse_date('2003-01-02')"]);
    expect(named.columns).toEqual(["parse_date('1/2/3')"]);
  });

  it("keeps the reading when another rewrite fails and the query runs again", async () => {
    // parent() is rewritten; findfirst() was until 0.25 (w6/m14).
    const query = "SELECT parent(1) AS p, parse_date(narration) AS d";
    mockEngine.answer = (text) => ({
      columns: [],
      rows: [],
      errors: [
        {
          message: `PARENT expects in ${text}`,
          severity: "error",
        } as QueryResult["errors"][number],
      ],
    });
    await run(query);
    const read = `SELECT parent(1) AS p, parse_date(${GUARD("narration")}) AS d`;
    expect(mockRan).toEqual([withStockParentLeaf(read), read]);
  });

  it("words the refusal of a year before 100 read from a column", async () => {
    mockEngine.answer = () => ({
      columns: [],
      rows: [],
      errors: [
        {
          message:
            "Query execution error: type error: PARSE_DATE: cannot parse '~before-100~0004-07-26' (one-arg parse_date covers ISO/numeric/month-name formats)",
          severity: "error",
        } as QueryResult["errors"][number],
      ],
    });
    const result = await run("SELECT parse_date(meta('due')) AS d");
    expect(mockRan).toEqual([
      `SELECT parse_date(${GUARD("meta('due')")}) AS d`,
    ]);
    expect(result.errors[0]?.message).toMatch(
      /^Query execution error: type error: PARSE_DATE: a value reads as 0004-07-26, a year before 100, .* name the format: parse_date\(x, '%m\/%d\/%y'\)$/,
    );
  });

  it("refuses a literal stock reads as no date before it runs", async () => {
    const result = await run("SELECT date WHERE parse_date('31/4/26') < date");
    expect(mockRan).toEqual([]);
    expect(result.errors[0]?.message).toMatch(
      /^PARSE_DATE: cannot parse '31\/4\/26': day is out of range for month \(stock reads it as 2026-04-31\)\./,
    );
  });

  it("runs an ISO literal and the two-argument form as written", async () => {
    const query =
      "SELECT parse_date('2026-07-04') AS a, parse_date(narration, '%m/%d/%y') AS b";
    await run(query);
    expect(mockRan).toEqual([query]);
  });
});
