import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

// The engine answers every query with no rows, so a test sees which texts the
// query path hands it.
const engineQuery = jest.fn((_query: string): QueryResult => ({
  columns: [],
  rows: [],
  errors: [],
}));
// The query path first asks whether the ledger answers any query
// (`refusesQueries`, w6/m14); the stub says it does, and keeps that probe out
// of the texts a test sees.
const ledgerQuery = (text: string): QueryResult =>
  text === "SELECT date LIMIT 0"
    ? { columns: ["date"], rows: [], errors: [] }
    : engineQuery(text);
jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    query: (_source: string, text: string) => engineQuery(text),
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
        query: ledgerQuery,
        free: () => undefined,
      }),
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import {
  MAX_SELECT_COLUMNS,
  selectColumnError,
  selectColumnRefusal,
  selectColumns,
  TABLE_STAR_COLUMNS,
} from "../star-columns";

/** The 262,144 bytes backend-v2 lets a query hold (`MAX_BQL_QUERY_BYTES`). */
const CAP = 262_144;
const REFUSED = /^Query refused: a SELECT asks for [\d,]+ columns/;

/** `n` copies of `item`, comma separated. */
const list = (n: number, item: string) =>
  Array.from({ length: n }, () => item).join(", ");

/** `head`, then `item, ` repeated until `head + … + tail` fills the cap. */
const filled = (head: string, item: string, tail: string) =>
  `${head}${`${item}, `.repeat(Math.floor((CAP - head.length - tail.length - item.length) / (item.length + 2)))}${item}${tail}`;

describe("selectColumns", () => {
  it("counts a * over a table as the widest table's columns", () => {
    expect(selectColumns("SELECT *")).toBe(TABLE_STAR_COLUMNS);
    expect(selectColumns("SELECT * FROM #postings")).toBe(TABLE_STAR_COLUMNS);
    expect(selectColumns("SELECT *, date, * FROM #postings")).toBe(
      2 * TABLE_STAR_COLUMNS + 1,
    );
  });

  it("counts a * over a subquery as its columns, and the widest SELECT", () => {
    expect(selectColumns("SELECT * FROM (SELECT a, b)")).toBe(2);
    expect(selectColumns("SELECT *, *, c FROM (SELECT a, b)")).toBe(5);
    expect(selectColumns("SELECT DISTINCT *, * FROM (SELECT a, b)")).toBe(4);
    // The subquery asks for more than the SELECT that reads one of them.
    expect(selectColumns("SELECT a FROM (SELECT *, *, *)")).toBe(
      3 * TABLE_STAR_COLUMNS,
    );
  });

  it("multiplies stars over stars", () => {
    expect(
      selectColumns("SELECT *, * FROM (SELECT *, *, * FROM (SELECT a, b))"),
    ).toBe(12);
    expect(
      selectColumns("SELECT *, * FROM (SELECT *, * FROM #postings WHERE true)"),
    ).toBe(4 * TABLE_STAR_COLUMNS);
    // Too many to count exactly is still past the limit.
    const deep = Array.from(
      { length: 40 },
      () => `SELECT ${list(100, "*")} FROM (`,
    ).join("");
    expect(selectColumns(`${deep}SELECT a${")".repeat(40)}`)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it("reads a * in a call or an operation as one column", () => {
    expect(selectColumns("SELECT count(*), a * b, (*)")).toBe(3);
  });

  it("reads nothing from a query without a *, or with an unterminated literal", () => {
    expect(selectColumns("SELECT date, account, position")).toBe(0);
    expect(selectColumns("SELECT *, * FROM (SELECT 'a")).toBe(0);
  });
});

describe("selectColumnRefusal", () => {
  /** `k` stars over a subquery of 4,096 columns, and `extra` more items. */
  const starsOver4096 = (k: number, extra = 0) =>
    `SELECT ${list(k, "*")}${", a".repeat(extra)} FROM (SELECT ${list(4096, "date")})`;

  it("answers a SELECT at the limit and refuses the first past it, naming both", () => {
    const at = starsOver4096(MAX_SELECT_COLUMNS / 4096);
    expect(selectColumns(at)).toBe(MAX_SELECT_COLUMNS);
    expect(selectColumnRefusal(at)).toBeUndefined();
    const past = starsOver4096(MAX_SELECT_COLUMNS / 4096, 1);
    expect(selectColumnRefusal(past)).toBe(
      `Query refused: a SELECT asks for ${(MAX_SELECT_COLUMNS + 1).toLocaleString("en-US")} columns, each * counting as every column of the table or FROM (SELECT …) it reads, over the limit of ${MAX_SELECT_COLUMNS.toLocaleString("en-US")}. Name the columns you need, or write one * per SELECT.`,
    );
  });

  // Texts past the size cap: a query of one * is not parsed when its commas
  // leave it short of the limit, and refused as the count refuses it when not.
  it("refuses one * beside items exactly where the count does", () => {
    const oneStar = (items: number) => `SELECT *, ${list(items, "a")}`;
    const room = MAX_SELECT_COLUMNS - TABLE_STAR_COLUMNS;
    expect(selectColumns(oneStar(room))).toBe(MAX_SELECT_COLUMNS);
    expect(selectColumnRefusal(oneStar(room))).toBeUndefined();
    expect(selectColumnRefusal(oneStar(room + 1))).toMatch(REFUSED);
  });

  it("answers the star queries ledgers write", () => {
    for (const query of [
      "SELECT *",
      "SELECT * FROM #postings WHERE account ~ 'Expenses' ORDER BY date DESC LIMIT 50",
      "SELECT * FROM #entries WHERE type = 'transaction'",
      "SELECT * FROM (SELECT account, sum(position) AS total GROUP BY account) WHERE total != 0",
      "SELECT DISTINCT * FROM (SELECT account, currency)",
      "SELECT count(*) FROM #postings",
    ]) {
      expect(selectColumnRefusal(query)).toBeUndefined();
    }
  });

  // No query stock answers is refused: stock reads a * only alone, so its
  // columns are ones the query names, two bytes each at least.
  it("answers a * over every column a query at the size cap can name", () => {
    for (const query of [
      filled("SELECT * FROM (SELECT ", "a", ")"),
      filled("SELECT * FROM (SELECT * FROM (SELECT ", "a", "))"),
      filled("SELECT * FROM (SELECT ", "a", " FROM (SELECT date AS a))"),
      // One * beside other items stands for columns named once.
      `SELECT *, ${list(Math.floor(CAP / 7), "a")} FROM (SELECT ${list(Math.floor(CAP / 7), "a")})`,
      // Stars over tables, as many as the request thread's operators allow.
      `SELECT ${list(2000, "*")} FROM #postings`,
    ]) {
      expect(Buffer.byteLength(query)).toBeLessThanOrEqual(CAP);
      expect(selectColumnRefusal(query)).toBeUndefined();
      expect(bqlComplexityRefusal(query)).toBeUndefined();
    }
  });

  // w31-routine/383: rustledger 0.24.0 built 8,000,000 columns for the first in about
  // a second and 330 MB, and at the cap would take minutes and pass 4 GB.
  it("refuses stars that multiply a subquery's columns, on the request thread", () => {
    for (const query of [
      `SELECT ${list(1000, "*")} FROM (SELECT ${list(8000, "x")})`,
      filled(`SELECT ${list(2000, "*")} FROM (SELECT `, "x", ")"),
      filled(
        `SELECT ${list(900, "*")} FROM (SELECT ${list(900, "*")} FROM (SELECT `,
        "x",
        "))",
      ),
      `SELECT ${list(100, "*")} FROM (SELECT ${list(100, "*")} FROM #postings WHERE true)`,
    ]) {
      expect(Buffer.byteLength(query)).toBeLessThanOrEqual(CAP);
      expect(bqlComplexityRefusal(query)).toMatch(REFUSED);
    }
  });
});

describe("the query path", () => {
  beforeEach(() => engineQuery.mockClear());

  const FILES = { "main.bean": "2026-01-01 open Assets:Cash USD\n" };

  // The request thread's 2,000 operators keep a query this wide from the
  // worker; the worker refuses it on its own all the same.
  it("refuses a SELECT past the limit before the engine reads it", async () => {
    const query = `SELECT ${list(5000, "*")} FROM #postings`;
    expect(bqlComplexityRefusal(query)).toMatch(/operators/);
    const result = await queryLedgerFilesResultInProcess(
      FILES,
      "main.bean",
      query,
    );
    expect(result.errors.map(({ message }) => message)).toEqual([
      expect.stringMatching(REFUSED),
    ]);
    expect(result.rows).toEqual([]);
    expect(engineQuery).not.toHaveBeenCalled();
  });

  it("hands the engine a SELECT within the limit", async () => {
    const query = `SELECT ${list(32, "*")} FROM (SELECT ${list(4096, "date")})`;
    const result = await queryLedgerFilesResultInProcess(
      FILES,
      "main.bean",
      query,
    );
    expect(result.errors).toEqual([]);
    expect(engineQuery).toHaveBeenCalledWith(query);
  });

  it("builds the refusal as the engine path's query error", () => {
    expect(selectColumnError("SELECT *, * FROM (SELECT a, b)")).toBeUndefined();
    expect(
      selectColumnError(
        `SELECT ${list(1000, "*")} FROM (SELECT ${list(8000, "x")})`,
      )?.errors,
    ).toEqual([
      expect.objectContaining({
        severity: "error",
        phase: "query",
        hint: "Name the columns you need, or write one * per SELECT.",
      }),
    ]);
  });
});
