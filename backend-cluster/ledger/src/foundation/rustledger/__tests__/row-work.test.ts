import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

// The engine answers every query with no rows, so a test sees which texts the
// query path hands it. Its ledger holds one transaction with a posting for
// each indented line of the source, the rows a query reads.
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
      fromFiles: (files: Record<string, string>) => {
        const postings =
          Object.values(files).join("\n").match(/^ +\S/gm)?.length ?? 0;
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () =>
            (postings === 0
              ? []
              : [
                  {
                    type: "transaction",
                    postings: Array.from({ length: postings }, () => ({})),
                  },
                ]) as DirectiveJson[],
          expandPads: () => ({
            directives: [] as DirectiveJson[],
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => 0,
          query: ledgerQuery,
          free: () => undefined,
        };
      },
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import {
  ANY_LEDGER_ROW_WORK,
  MAX_QUERY_WORK,
  rowWork,
  rowWorkError,
  rowWorkRefusal,
  VALUE_UNITS,
} from "../row-work";
import { TABLE_STAR_COLUMNS } from "../star-columns";

/** The 262,144 bytes backend-v2 lets a query hold (`MAX_BQL_QUERY_BYTES`). */
const CAP = 262_144;
const REFUSED = /^Query refused: it does [\d,]+ units of work on each row/;

/** `n` copies of `item`, comma separated. */
const list = (n: number, item: string) =>
  Array.from({ length: n }, () => item).join(", ");

/** `head`, then `item, ` repeated until `head + … + tail` fills the cap. */
const filled = (head: string, item: string, tail: string) =>
  `${head}${`${item}, `.repeat(Math.floor((CAP - head.length - tail.length - item.length) / (item.length + 2)))}${item}${tail}`;

/** 200 account names, the kind of list an agent writes. */
const ACCOUNTS = list(200, "'Expenses:Household:Groceries:Weekly'");

describe("rowWork", () => {
  it("counts each word, literal and operator one, and each value eight more", () => {
    expect(rowWork("SELECT date")).toEqual({
      terms: 2,
      built: 0,
      values: 1,
      work: 10,
    });
    expect(rowWork("SELECT date WHERE account IN ('a', 'b', 'c')")).toEqual({
      terms: 8,
      built: 0,
      values: 1,
      work: 8 + VALUE_UNITS,
    });
    // SELECT account sum position WHERE year = 2026 GROUP BY account ORDER
    // BY account 2 DESC LIMIT 10, and two columns and three keys.
    expect(
      rowWork(
        "SELECT account, sum(position) WHERE year = 2026 GROUP BY account ORDER BY account, 2 DESC LIMIT 10",
      ),
    ).toEqual({
      terms: 18,
      built: 0,
      values: 5,
      work: 18 + 5 * VALUE_UNITS,
    });
  });

  it("counts every element of an IN (…) list and every argument of a call", () => {
    const base = rowWork("SELECT date WHERE account IN ('a')").work;
    expect(
      rowWork(`SELECT date WHERE account IN (${list(1000, "'a'")})`).work,
    ).toBe(base + 999);
    expect(rowWork(`SELECT coalesce(${list(1000, "NULL")}, account)`)).toEqual({
      terms: 1003,
      built: 0,
      values: 1,
      work: 1003 + VALUE_UNITS,
    });
  });

  it("counts a date literal one, and a long string literal by its bytes", () => {
    expect(rowWork("SELECT date WHERE date > 2026-01-01").terms).toBe(6);
    expect(rowWork("SELECT date WHERE date > 2026 - 1 - 1").terms).toBe(10);
    // 64 bytes with the quotes cost one unit, and each 16 bytes past them one.
    expect(rowWork(`SELECT '${"x".repeat(62)}'`).terms).toBe(2);
    expect(rowWork(`SELECT '${"x".repeat(63)}'`).terms).toBe(3);
    expect(rowWork(`SELECT '${"x".repeat(78)}'`).terms).toBe(3);
    expect(rowWork(`SELECT '${"x".repeat(79)}'`).terms).toBe(4);
    // 80 bytes of two-byte characters and the quotes: 18 bytes past 64.
    expect(rowWork(`SELECT "${"é".repeat(40)}"`).terms).toBe(4);
  });

  it("counts a * as the columns it stands for, and adds up every SELECT", () => {
    expect(rowWork("SELECT * FROM #postings")).toEqual({
      terms: 4,
      built: 0,
      values: TABLE_STAR_COLUMNS,
      work: 4 + TABLE_STAR_COLUMNS * VALUE_UNITS,
    });
    expect(rowWork("SELECT count(*) FROM #postings").values).toBe(1);
    // The subquery computes its two columns, and the * reads both again.
    expect(rowWork("SELECT * FROM (SELECT a, b) ORDER BY a").values).toBe(5);
    expect(
      rowWork("SELECT count(*) FROM (SELECT * FROM (SELECT * FROM #postings))")
        .values,
    ).toBe(2 * TABLE_STAR_COLUMNS + 1);
  });

  it("counts the FROM of a statement that is not a SELECT", () => {
    expect(rowWork("JOURNAL 'Assets' FROM account IN ('a', 'b')")).toEqual({
      terms: 7,
      built: 0,
      values: 0,
      work: 7,
    });
  });

  it("reads nothing from a query with an unterminated literal", () => {
    expect(rowWork(`SELECT ${list(500, "a")} WHERE b = 'c`).work).toBe(0);
  });
});

describe("rowWorkRefusal", () => {
  const never = () => {
    throw new Error("the rows are read only for a query that does too much");
  };

  it("answers the queries ledgers write over any ledger, without reading its rows", () => {
    for (const query of [
      "SELECT date, payee, narration, position WHERE account ~ 'Expenses' ORDER BY date DESC LIMIT 50",
      "SELECT * FROM #postings",
      "SELECT * FROM #entries WHERE type = 'transaction'",
      "SELECT account, sum(position) GROUP BY account ORDER BY account",
      "SELECT count(*) FROM (SELECT * FROM (SELECT * FROM #postings))",
      // Three stars nested, and keys beside them.
      "SELECT * FROM (SELECT * FROM (SELECT * FROM #postings)) ORDER BY date, account",
      // w31-routine/385: the lists people and agents write.
      `SELECT date, account, position WHERE account IN (${ACCOUNTS})`,
      `SELECT payee, sum(position) WHERE payee IN (${list(300, "'Corner Grocery'")}) GROUP BY payee`,
      `SELECT date, position WHERE date IN (${list(200, "2026-01-01")})`,
      `SELECT account, sum(position) GROUP BY account HAVING account IN (${ACCOUNTS})`,
      `JOURNAL 'Assets' FROM account IN (${ACCOUNTS})`,
      `SELECT date WHERE narration = '${"x".repeat(1000)}'`,
      `SELECT date WHERE account IN (${list(ANY_LEDGER_ROW_WORK - 13, "'a'")})`,
    ]) {
      expect(rowWork(query).work).toBeLessThanOrEqual(ANY_LEDGER_ROW_WORK);
      expect(rowWorkRefusal(query, never)).toBeUndefined();
    }
  });

  it("answers an IN (…) list at the limit and refuses the first past it, naming both", () => {
    const rows = 1000;
    // SELECT date WHERE account IN and its elements, and one column.
    const elements = Math.floor(MAX_QUERY_WORK / rows) - 5 - VALUE_UNITS;
    const at = `SELECT date WHERE account IN (${list(elements, "'x'")})`;
    expect(rowWork(at).work * rows).toBeLessThanOrEqual(MAX_QUERY_WORK);
    expect(rowWorkRefusal(at, () => rows)).toBeUndefined();
    const past = `SELECT date WHERE account IN (${list(elements + 1, "'x'")})`;
    const work = elements + 6 + VALUE_UNITS;
    expect(rowWorkRefusal(past, () => rows)).toBe(
      `Query refused: it does ${work.toLocaleString("en-US")} units of work on each row it reads, and this ledger's tables hold up to 1,000 rows: ${(work * rows).toLocaleString("en-US")} units, more than the limit of ${MAX_QUERY_WORK.toLocaleString("en-US")}. Each word, literal and operator is a unit, each element of an IN (…) list included and a string literal one more for each 16 bytes past its first 64 (${(elements + 6).toLocaleString("en-US")} units here), and each column and GROUP BY or ORDER BY key its SELECTs build is 8 more, a * building the columns of the table or FROM (SELECT …) it reads (8 units here). Shorten its IN (…) lists, literals and expressions, or build fewer columns and keys (1,024 units or fewer run over any ledger), or split it across queries.`,
    );
  });

  it("answers columns at the limit and refuses the first past it", () => {
    const rows = 1000;
    // SELECT, and each date a word and a value.
    const columns = Math.floor((MAX_QUERY_WORK / rows - 1) / (1 + VALUE_UNITS));
    const at = `SELECT ${list(columns, "date")}`;
    expect(rowWorkRefusal(at, () => rows)).toBeUndefined();
    expect(rowWorkRefusal(`${at}, date`, () => rows)).toMatch(REFUSED);
  });

  it("answers a query one past the any-ledger work over a ledger small enough", () => {
    const query = `SELECT date WHERE account IN (${list(ANY_LEDGER_ROW_WORK - 12, "'a'")})`;
    expect(rowWork(query).work).toBe(ANY_LEDGER_ROW_WORK + 1);
    const rows = Math.floor(MAX_QUERY_WORK / (ANY_LEDGER_ROW_WORK + 1));
    expect(rowWorkRefusal(query, () => rows)).toBeUndefined();
    expect(rowWorkRefusal(query, () => rows + 1)).toMatch(REFUSED);
  });

  // w31-routine/385: over 5,000 postings the first took 18.8 s through the worker's
  // query path, comparing each row with every element; the literal 11.7 s.
  it("refuses long IN (…) lists, argument lists and literals over a ledger's rows", () => {
    for (const query of [
      filled("SELECT date WHERE account IN (", "'x'", ")"),
      filled("SELECT date WHERE NOT account IN (", "'x'", ")"),
      filled("SELECT account IN (", "'x'", ")"),
      filled("SELECT date ORDER BY account IN (", "'x'", ")"),
      filled(
        "SELECT account, count(date) GROUP BY account HAVING account IN (",
        "'x'",
        ")",
      ),
      filled("SELECT date FROM account IN (", "'x'", ")"),
      filled(
        "SELECT count(*) FROM (SELECT date WHERE account IN (",
        "'x'",
        "))",
      ),
      filled("BALANCES FROM account IN (", "'x'", ")"),
      filled("JOURNAL 'Assets' FROM account IN (", "'x'", ")"),
      filled("SELECT coalesce(", "NULL", ", account)"),
      `SELECT '${"x".repeat(CAP - 16)}'`,
      `SELECT date WHERE upper('${"x".repeat(CAP - 64)}') = narration`,
    ]) {
      expect(Buffer.byteLength(query)).toBeLessThanOrEqual(CAP);
      expect(bqlComplexityRefusal(query)).toBeUndefined();
      expect(rowWorkRefusal(query, () => 5000)).toMatch(REFUSED);
    }
  });

  // w31-routine/384: over 1,000 postings the first trapped rustledger 0.24.0 after
  // 45 s; over 100 it took 2.2 s and 1.2 GB. The keys took 4.8 s and 2.1 GB.
  it("refuses many columns, keys or stars over a ledger's rows", () => {
    for (const query of [
      filled("SELECT ", "date", ""),
      filled("SELECT date, count(date) GROUP BY ", "date", ""),
      filled("SELECT date, count(date) GROUP BY ", "1", ""),
      `SELECT ${list(5000, "date")} LIMIT 1`,
      `SELECT ${list(100, "*")} FROM #postings`,
      `SELECT * FROM (SELECT ${list(2000, "date")})`,
    ]) {
      expect(Buffer.byteLength(query)).toBeLessThanOrEqual(CAP);
      expect(rowWorkRefusal(query, () => 1000)).toMatch(REFUSED);
    }
  });
});

describe("the query path over a ledger's rows", () => {
  beforeEach(() => engineQuery.mockClear());

  /** A ledger of `n` postings, two to a transaction. */
  const ledgerOf = (n: number) => ({
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Income:Salary USD",
      ...Array.from(
        { length: n / 2 },
        () => '2026-01-02 * "Pay"\n  Assets:Cash 10 USD\n  Income:Salary\n',
      ),
    ].join("\n"),
  });

  it("refuses a long IN (…) list over 5,000 postings before the engine reads it", async () => {
    const query = `SELECT date WHERE account IN (${list(52_000, "'x'")})`;
    expect(Buffer.byteLength(query)).toBeLessThanOrEqual(CAP);
    // The request thread cannot know the rows.
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    const result = await queryLedgerFilesResultInProcess(
      ledgerOf(5000),
      "main.bean",
      query,
    );
    expect(result.errors.map(({ message }) => message)).toEqual([
      expect.stringMatching(REFUSED),
    ]);
    expect(result.errors[0]?.message).toContain(
      "this ledger's tables hold up to 5,000 rows: 260,065,000 units",
    );
    expect(engineQuery).not.toHaveBeenCalled();
  });

  it("refuses many columns over 1,000 postings before the engine reads them", async () => {
    const query = `SELECT ${Array.from({ length: 52_000 }, () => "date").join(",")}`;
    const result = await queryLedgerFilesResultInProcess(
      ledgerOf(1000),
      "main.bean",
      query,
    );
    expect(result.errors[0]?.message).toContain(
      "this ledger's tables hold up to 1,000 rows: 468,001,000 units",
    );
    expect(engineQuery).not.toHaveBeenCalled();
  });

  it("hands the engine SELECT *, a list of 200 accounts over 100,000 postings, and a long list over few", async () => {
    for (const [query, postings] of [
      ["SELECT * FROM #postings", 1000],
      [`SELECT date, account WHERE account IN (${ACCOUNTS})`, 100_000],
      [`SELECT date WHERE account IN (${list(52_000, "'x'")})`, 300],
    ] as const) {
      engineQuery.mockClear();
      const result = await queryLedgerFilesResultInProcess(
        ledgerOf(postings),
        "main.bean",
        query,
      );
      expect(result.errors).toEqual([]);
      expect(engineQuery).toHaveBeenCalledWith(query);
    }
  });

  it("builds the refusal as the engine path's query error", () => {
    expect(rowWorkError("SELECT * FROM #postings", () => 1e6)).toBeUndefined();
    expect(
      rowWorkError(
        `SELECT date WHERE account IN (${list(5000, "'x'")})`,
        () => 5000,
      )?.errors,
    ).toEqual([
      expect.objectContaining({
        severity: "error",
        phase: "query",
        hint: "Shorten its IN (…) lists, literals and expressions, or build fewer columns and keys (1,024 units or fewer run over any ledger), or split it across queries.",
      }),
    ]);
  });
});
