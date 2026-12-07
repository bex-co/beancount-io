import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

// The engine answers every query with no rows, so a test sees which texts the
// query path hands it. Its ledger holds one transaction whose narration is
// the longest "…" string of the source, with a posting for each indented line.
const engineQuery = jest.fn((_query: string): QueryResult => ({
  columns: [],
  rows: [],
  errors: [],
}));
const getDirectives = jest.fn();
jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    query: (_source: string, text: string) => engineQuery(text),
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        const source = Object.values(files).join("\n");
        const postings = source.match(/^ +\S/gm)?.length ?? 0;
        const narration = (source.match(/"[^"]*"/g) ?? [])
          .map((quoted) => quoted.slice(1, -1))
          .reduce((a, b) => (b.length > a.length ? b : a), "");
        const directives = (
          postings === 0
            ? []
            : [
                {
                  type: "transaction",
                  narration,
                  postings: Array.from({ length: postings }, () => ({
                    account: "Assets:Cash",
                  })),
                },
              ]
        ) as DirectiveJson[];
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => getDirectives(directives) as DirectiveJson[],
          expandPads: () => ({
            directives: [] as DirectiveJson[],
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => 0,
          query: (text: string) => engineQuery(text),
          free: () => undefined,
        };
      },
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import { tokenize } from "../bql-tokens";
import { ANY_LEDGER_ROW_WORK, rowWork, rowWorkRefusal } from "../row-work";
import {
  ledgerValueWidths,
  MAX_CALL_BYTES,
  stringCalls,
  stringOutputError,
  stringOutputRefusal,
  VALUE_BYTES,
  type ValueWidths,
} from "../string-output";

/** The 262,144 bytes backend-v2 lets a query hold (`MAX_BQL_QUERY_BYTES`). */
const CAP = 262_144;
const REFUSED =
  /^Query refused: its (subst|upper|lower|joinstr)\(\) at position \d+ can build a string of up to [\d,]+ bytes on each row, more than the limit of 16,777,216\./;

/** w31-routine/386: an 80 KB query that built 1.6 GB and trapped rustledger 0.24.0. */
const REPRO = `SELECT subst('', '${"x".repeat(40_000)}', '${"y".repeat(40_000)}') LIMIT 1`;

/** What each subst(), upper(), lower() or joinstr() call can build. */
const outputs = (query: string, widths?: ValueWidths) =>
  stringCalls(
    (tokenize(query) ?? []).filter((token) => token.kind !== "space"),
    widths,
  ).outputs;

/** `body` wrapped in `depth` calls of `open`, each closed by `)`. */
const nested = (open: string, body: string, depth: number) =>
  `${open.repeat(depth)}${body}${")".repeat(depth)}`;

/** `inner` read by `depth` SELECTs, each a subst() of the one inside. */
const chained = (depth: number) => {
  let query = "SELECT narration AS s";
  for (let level = 0; level < depth; level += 1) {
    query = `SELECT subst('.+', '$0$0', s) AS s FROM (${query})`;
  }
  return query;
};

/** Queries people and agents write with the string functions. */
const ORDINARY = [
  "SELECT date, subst('\\s+', ' ', narration) AS memo WHERE account ~ 'Expenses' ORDER BY date DESC LIMIT 50",
  "SELECT subst('^Expenses:', '', account) AS category, sum(position) GROUP BY category",
  "SELECT subst('(\\d+)-(\\d+)', '$2/$1', narration), upper(payee), lower(account)",
  "SELECT date, joinstr(tags), joinstr(links), joinstr(other_accounts) WHERE account = 'Assets:Cash'",
  "SELECT joinstr(other_accounts) AS o, count(*) AS n GROUP BY o ORDER BY o",
  "SELECT upper(cost_label) AS u, count(*) AS n GROUP BY u ORDER BY u",
  "SELECT joinstr(balance), joinstr(position) WHERE account ~ 'Assets'",
  "SELECT upper(subst('[^A-Za-z]+', ' ', lower(trim(narration))))",
  "SELECT joinstr(tags) AS t, count(*) AS n FROM #postings GROUP BY t",
  "SELECT subst('a', 'b', subst('c', 'd', subst('e', 'f', narration)))",
  `SELECT date WHERE subst('[- ]', '', narration) IN (${Array.from({ length: 200 }, (_, n) => `'Invoice${n}'`).join(", ")})`,
  "JOURNAL 'Assets' FROM upper(narration) ~ 'RENT'",
  "SELECT * FROM (SELECT upper(narration) AS n, date) WHERE n ~ 'PAY'",
];

describe("stringCalls", () => {
  it("bounds subst() by an empty match before every character of its text and after the last", () => {
    // The engine answers `xxaxxbxxcxx`, eleven bytes.
    expect(outputs("SELECT subst('', 'xx', 'abc')")).toEqual([11]);
    // 40,000 y and 40,001 replacements of 40,000 x: what the engine built.
    expect(outputs(REPRO)).toEqual([1_600_080_000]);
    // A $0 copies a match, no longer than the text: `abcabc` is within it.
    expect(outputs("SELECT subst('.+', '$0$0', 'abc')")).toEqual([19]);
    // Bytes, not characters: `-é-` is four.
    expect(outputs("SELECT subst('', '-', 'é')")).toEqual([5]);
  });

  it("counts upper() and lower() three bytes for each, and joinstr() its arguments with a separator", () => {
    expect(outputs("SELECT upper('abcd'), lower('ΐ')")).toEqual([12, 6]);
    expect(outputs("SELECT joinstr('ab', 'cde', 'f')")).toEqual([
      2 + 3 + 1 + 4,
    ]);
  });

  it("reads a column at the value width, and an inventory or entry joinstr() writes out at the held width", () => {
    const widths = { text: 100, held: 5000 };
    expect(outputs("SELECT upper(narration)", widths)).toEqual([300]);
    expect(
      outputs("SELECT joinstr(tags), joinstr(other_accounts)", widths),
    ).toEqual([100, 100]);
    expect(
      outputs(
        "SELECT joinstr(balance), joinstr(entry), joinstr(sum(position))",
        widths,
      ),
    ).toEqual([5000, 5000, 5002]);
    // A call that returns no longer than its longest argument, or a ledger
    // value, builds nothing past it.
    expect(
      outputs("SELECT upper(trim(meta('k'))), upper(substr('abc', 1))", widths),
    ).toEqual([3 * 102, 300]);
    // Without the ledger, each value counts as a short one.
    expect(outputs("SELECT upper(narration), joinstr(balance)")).toEqual([
      3 * VALUE_BYTES,
      VALUE_BYTES,
    ]);
  });

  it("multiplies nested calls, and a FROM (SELECT …) column carries its items' bytes", () => {
    const doubled = outputs(
      `SELECT ${nested("subst('.+', '$0$0', ", "narration", 3)}`,
    );
    expect(doubled).toEqual([324, 1624, 8124]);
    expect(outputs(chained(3))).toEqual(doubled);
    // A * hands on the subquery's columns, as long as they are.
    expect(
      outputs(
        "SELECT upper(s) FROM (SELECT * FROM (SELECT subst('', 'xx', narration) AS s))",
      ),
    ).toEqual([194, 3 * 194]);
  });

  it("reads two literals with nothing between them as one, as the engine does", () => {
    // The engine reads `'it''s'` as the five characters `it''s`.
    expect(outputs("SELECT upper('it''s')")).toEqual([15]);
    expect(outputs("SELECT upper('it' 's')")).toEqual([6]);
  });

  it("counts the calls of a statement that is not a SELECT, and of every clause", () => {
    expect(
      outputs("JOURNAL 'Assets' FROM subst('', 'xx', narration) = 'x'"),
    ).toEqual([194]);
    expect(
      outputs(
        "SELECT date WHERE upper(payee) = 'A' GROUP BY lower(account) ORDER BY joinstr(tags)",
      ),
    ).toEqual([192, 192, 64]);
  });
});

describe("stringOutputRefusal", () => {
  it("refuses the 80 KB subst() that built 1.6 GB, naming the call, its bytes and the limit", () => {
    expect(stringOutputRefusal(REPRO)).toBe(
      "Query refused: its subst() at position 7 can build a string of up to 1,600,080,000 bytes on each row, more than the limit of 16,777,216. subst(pattern, replacement, text) can write its replacement before every character of its text, (text + 1) × (replacement + 1) bytes, upper() and lower() three bytes for each one, and joinstr() all of its arguments; a literal counts as its bytes, a nested call as what it can build, and a column or other value read from the ledger as 64 bytes. Shorten the replacement or the text it is written into, nest fewer string calls, or build the string outside the query.",
    );
    // The request thread refuses it before the ledger is loaded.
    expect(bqlComplexityRefusal(REPRO)).toBe(stringOutputRefusal(REPRO));
  });

  it("answers a call at the limit and refuses the first past it", () => {
    const at = `SELECT subst('', '${"x".repeat(4095)}', '${"y".repeat(4095)}')`;
    expect(outputs(at)).toEqual([MAX_CALL_BYTES - 1]);
    expect(stringOutputRefusal(at)).toBeUndefined();
    const past = `SELECT subst('', '${"x".repeat(4096)}', '${"y".repeat(4096)}')`;
    expect(stringOutputRefusal(past)).toMatch(REFUSED);
  });

  // In process, thirty nested `subst('.+', '$0$0', …)` around `narration`,
  // 654 bytes, trapped the engine after 12 s and 3.5 GB.
  it("refuses short queries whose calls multiply, over a column or a subquery's", () => {
    for (const query of [
      `SELECT ${nested("subst('.+', '$0$0', ", "narration", 30)} LIMIT 1`,
      chained(30),
      `SELECT subst('', '${"x".repeat(1000)}', subst('', '${"x".repeat(1000)}', narration))`,
      `SELECT ${nested("upper(", "'x'", 16)}`,
      `SELECT joinstr(${Array.from({ length: 1500 }, () => `upper(subst('', '${"x".repeat(64)}', payee))`).join(", ")})`,
      `JOURNAL 'Assets' FROM subst('', '${"x".repeat(CAP - 128)}', narration) = 'x'`,
      `SELECT date WHERE subst('', narration, '${"y".repeat(CAP - 128)}') = 'x'`,
    ]) {
      expect(Buffer.byteLength(query)).toBeLessThanOrEqual(CAP);
      expect(bqlComplexityRefusal(query)).toMatch(REFUSED);
    }
  });

  it("answers the queries people and agents write", () => {
    for (const query of ORDINARY) {
      expect(stringOutputRefusal(query)).toBeUndefined();
      expect(bqlComplexityRefusal(query)).toBeUndefined();
      expect(rowWork(query).work).toBeLessThanOrEqual(ANY_LEDGER_ROW_WORK);
    }
  });

  it("reads the ledger's values only for a query that builds strings and passes with short ones", () => {
    const ledger = jest.fn(() => ({ text: 100_000, held: 100_000 }));
    expect(
      stringOutputRefusal("SELECT date, narration", ledger),
    ).toBeUndefined();
    expect(stringOutputRefusal(REPRO, ledger)).toMatch(REFUSED);
    expect(ledger).not.toHaveBeenCalled();
    // 1,001 × 1,000 bytes with a 1,000-byte narration; 100 MB with the
    // ledger's 100,000-byte one.
    const query = `SELECT subst('', '${"x".repeat(1000)}', narration)`;
    expect(stringOutputRefusal(query)).toBeUndefined();
    expect(stringOutputRefusal(query, ledger)).toMatch(
      /up to 100,101,000 bytes on each row.* as the longest this ledger holds, 100,000 bytes \(100,000 for an inventory, position or entry joinstr\(\) writes out\)/,
    );
    expect(ledger).toHaveBeenCalledTimes(1);
    expect(
      stringOutputRefusal("SELECT upper(narration)", () => ({
        text: 1000,
        held: 1000,
      })),
    ).toBeUndefined();
  });

  it("builds the refusal as the engine path's query error", () => {
    const short = () => ({ text: 64, held: 64 });
    expect(stringOutputError("SELECT upper(narration)", short)).toBeUndefined();
    expect(stringOutputError(REPRO, short)?.errors).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(REFUSED),
        severity: "error",
        phase: "query",
        hint: "Shorten the replacement or the text it is written into, nest fewer string calls, or build the string outside the query.",
      }),
    ]);
  });
});

describe("ledgerValueWidths", () => {
  const transaction = (narration: string, postings: object[]) =>
    ({
      type: "transaction",
      date: "2026-01-02",
      flag: "*",
      narration,
      tags: [],
      links: [],
      postings,
    }) as unknown as DirectiveJson;
  const lot = (n: number) => ({
    account: "Assets:Broker",
    units: { number: "1", currency: "HOOL" },
    cost: { number: `${n}`, currency: "USD", date: "2026-01-02" },
  });

  it("bounds a value by every string of its directive, and an inventory by its lots", () => {
    const short = ledgerValueWidths(
      [transaction("Pay", [{ account: "Assets:Cash" }])],
      ["main.bean"],
    );
    expect(short.text).toBeGreaterThan(VALUE_BYTES);
    expect(short.text).toBeLessThan(500);
    expect(short.held).toBe(short.text);

    const long = ledgerValueWidths(
      [transaction("x".repeat(100_000), [{ account: "Assets:Cash" }])],
      [],
    );
    expect(long.text).toBeGreaterThan(100_000);
    expect(long.text).toBeLessThan(100_500);

    // Each lot is a position of the inventory joinstr() writes out.
    const lots = ledgerValueWidths(
      Array.from({ length: 1000 }, (_, n) => transaction("Buy", [lot(n)])),
      [],
    );
    expect(lots.text).toBeLessThan(1000);
    expect(lots.held).toBeGreaterThan(1000 * 40);
  });

  it("counts a file's path, which the filename and location columns read", () => {
    const path = `${"dir/".repeat(500)}main.bean`;
    expect(ledgerValueWidths([], [path]).text).toBeGreaterThan(path.length);
  });
});

describe("rowWork", () => {
  it("counts the string a call builds as a literal of its bytes", () => {
    // 3 × 64 bytes of upper(narration): 8 units past the first 64.
    expect(rowWork("SELECT upper(narration)")).toEqual({
      terms: 3,
      built: 8,
      values: 1,
      work: 3 + 8 + 8,
    });
    expect(rowWork("SELECT joinstr(tags)").built).toBe(0);
    expect(
      rowWork(`SELECT subst('', '${"x".repeat(4095)}', '${"y".repeat(4095)}')`)
        .built,
    ).toBe(Math.ceil((MAX_CALL_BYTES - 1 - 64) / 16));
  });

  it("refuses a short query whose calls build megabytes on each of a ledger's rows", () => {
    const query = `SELECT subst('', '${"x".repeat(1000)}', '${"y".repeat(1000)}')`;
    expect(query.length).toBeLessThan(ANY_LEDGER_ROW_WORK * 3);
    expect(rowWorkRefusal(query, () => 1)).toBeUndefined();
    expect(rowWorkRefusal(query, () => 1000)).toMatch(
      /^Query refused: it does [\d,]+ units of work on each row it reads, and this ledger's tables hold up to 1,000 rows: .* each string a subst\(\), upper\(\), lower\(\) or joinstr\(\) call can build one more for each 16 bytes past its first 64, a value read from the ledger counted as 64 bytes \(62,621 units here\),/,
    );
  });
});

describe("the query path", () => {
  beforeEach(() => {
    engineQuery.mockClear();
    getDirectives.mockClear();
    getDirectives.mockImplementation((directives: unknown) => directives);
  });

  /** A ledger of two postings whose narration is `narration`. */
  const ledgerOf = (narration: string) => ({
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Income:Salary USD",
      `2026-01-02 * "${narration}"\n  Assets:Cash 10 USD\n  Income:Salary\n`,
    ].join("\n"),
  });

  it("refuses the 80 KB subst() before the engine reads it, without reading the ledger's values", async () => {
    const result = await queryLedgerFilesResultInProcess(
      ledgerOf("Pay"),
      "main.bean",
      REPRO,
    );
    expect(result.errors.map(({ message }) => message)).toEqual([
      expect.stringMatching(REFUSED),
    ]);
    expect(engineQuery).not.toHaveBeenCalled();
    expect(getDirectives).not.toHaveBeenCalled();
  });

  it("refuses a call over a ledger whose values make it too long, and hands the engine the same call over short ones", async () => {
    const query = `SELECT subst('', '${"x".repeat(1000)}', narration)`;
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    const long = await queryLedgerFilesResultInProcess(
      ledgerOf("x".repeat(20_000)),
      "main.bean",
      query,
    );
    expect(long.errors[0]?.message).toMatch(REFUSED);
    expect(long.errors[0]?.message).toContain(
      "as the longest this ledger holds",
    );
    expect(engineQuery).not.toHaveBeenCalled();

    const short = await queryLedgerFilesResultInProcess(
      ledgerOf("Pay"),
      "main.bean",
      query,
    );
    expect(short.errors).toEqual([]);
    expect(engineQuery).toHaveBeenCalledWith(query);
  });
});
