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
jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    query: () => ({ columns: [], rows: [], errors: [] }),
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
        query: (text: string) => engineQuery(text),
        free: () => undefined,
      }),
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import {
  MAX_ORDER_BY_LOOKUPS,
  orderByLookupError,
  orderByLookupRefusal,
  orderByLookups,
  WILDCARD_WIDTH,
} from "../order-by-lookups";
import { withStockOrderKeys } from "../stock-group-keys";
import { scaled } from "./growth";

/** The 262,144 bytes backend-v2 lets a query hold (`MAX_BQL_QUERY_BYTES`). */
const CAP = 262_144;

/** `SELECT <items> ORDER BY <keys>`, each list `item`/`key` repeated. */
const listed = (items: number, keys: number, item = "x", key = "y") =>
  `SELECT ${Array.from({ length: items }, () => item).join(", ")} ORDER BY ${Array.from({ length: keys }, () => key).join(", ")}`;

/** Half of `size` in items, half in keys: the shape w31-routine/382 found. */
const halves = (item: string, key: string) => (size: number) =>
  listed(
    Math.floor(size / 2 / (item.length + 2)),
    Math.floor(size / 2 / (key.length + 2)),
    item,
    key,
  );
const atCap = (item: string, key: string) => halves(item, key)(CAP);

describe("orderByLookups", () => {
  it("counts a SELECT's ORDER BY keys and the characters of its lists", () => {
    // "SELECT a, b" is 11 characters, "ORDER BY c, d" 13.
    expect(orderByLookups("SELECT a, b ORDER BY c, d")).toEqual({
      keys: 2,
      width: 24,
    });
    // The WHERE list is not read for a key; GROUP BY is.
    expect(
      orderByLookups(
        "SELECT a WHERE account ~ 'Assets' GROUP BY a ORDER BY a DESC LIMIT 5",
      ),
    ).toEqual({ keys: 1, width: 8 + 10 + 15 });
  });

  it("reads nothing from a query without ORDER BY", () => {
    expect(orderByLookups("SELECT x, y, z GROUP BY x")).toEqual({
      keys: 0,
      width: 0,
    });
    expect(orderByLookups("SELECT order_number FROM #postings")).toEqual({
      keys: 0,
      width: 0,
    });
  });

  it("counts a key list's commas only at its own level", () => {
    expect(
      orderByLookups("SELECT a ORDER BY coalesce(b, c), 'd, e', f"),
    ).toMatchObject({ keys: 3 });
    // A list written twice is the engine's syntax error: each counts alone.
    expect(orderByLookups("SELECT x ORDER BY a, b ORDER BY c")).toEqual({
      keys: 2,
      width: 8 + 13 + 10,
    });
    // A window's ORDER BY sorts inside its call, not the SELECT's columns.
    expect(
      orderByLookups("SELECT a, row_number() OVER (ORDER BY b, c)"),
    ).toEqual({ keys: 0, width: 0 });
  });

  it("counts a * over a table as its columns, and over a subquery as that SELECT list", () => {
    expect(orderByLookups("SELECT * ORDER BY x")).toEqual({
      keys: 1,
      width: 8 + WILDCARD_WIDTH + 10,
    });
    expect(orderByLookups("SELECT * FROM (SELECT a, b) ORDER BY x")).toEqual({
      keys: 1,
      width: 8 + 11 + 10,
    });
    // Stars over stars multiply: 2 × (11 + 2 × 128), around "SELECT *, *".
    expect(
      orderByLookups(
        "SELECT *, * FROM (SELECT *, * FROM #postings) ORDER BY x",
      ),
    ).toEqual({ keys: 1, width: 11 + 2 * (11 + 2 * WILDCARD_WIDTH) + 10 });
  });

  it("measures each SELECT on its own and answers the one that reads the most", () => {
    expect(
      orderByLookups("SELECT a FROM (SELECT b, c ORDER BY d, e, f) ORDER BY g"),
    ).toEqual({ keys: 3, width: 11 + 16 });
  });

  it("leaves an unterminated literal to the engine's syntax error", () => {
    expect(orderByLookups("SELECT x ORDER BY y, 'z")).toEqual({
      keys: 0,
      width: 0,
    });
  });

  it.each<[string, (size: number) => string]>([
    ["x, … ORDER BY y, …", halves("x", "y")],
    ["Ä, … ORDER BY Ö, …", halves("Ä", "Ö")],
    ["*, … ORDER BY length(y), …", halves("*", "length(y)")],
    [
      "* over a subquery of x, … ORDER BY y, …",
      (size) => `SELECT * FROM (${halves("x", "y")(size)})`,
    ],
  ])(
    "reads %s at the size cap in time that grows with its length",
    async (_, sized) => {
      const { ms, limit } = await scaled(CAP, (size) =>
        orderByLookups(sized(size)),
      );
      expect(ms).toBeLessThan(limit);
    },
  );
});

describe("orderByLookupRefusal", () => {
  /** "SELECT x" and "ORDER BY y,…,y": 8 and 2k + 8 characters. */
  const keysOf = (k: number) =>
    `SELECT x ORDER BY ${Array.from({ length: k }, () => "y").join(",")}`;
  const largest = (() => {
    let k = 1;
    while ((k + 1) * (2 * (k + 1) + 16) <= MAX_ORDER_BY_LOOKUPS) k += 1;
    return k;
  })();

  it("answers a query at the limit and refuses the first past it, naming both", () => {
    expect(orderByLookups(keysOf(largest))).toEqual({
      keys: largest,
      width: 2 * largest + 16,
    });
    expect(orderByLookupRefusal(keysOf(largest))).toBeUndefined();
    const refusal = orderByLookupRefusal(keysOf(largest + 1));
    expect(refusal).toContain(`${(largest + 1).toLocaleString("en-US")} keys`);
    expect(refusal).toContain(
      `over the limit of ${MAX_ORDER_BY_LOOKUPS.toLocaleString("en-US")}`,
    );
  });

  it("answers the ORDER BY queries ledgers write", () => {
    for (const query of [
      "SELECT date, narration, position WHERE account ~ 'Expenses' ORDER BY date DESC LIMIT 50",
      "SELECT account, sum(position) AS total GROUP BY account ORDER BY account",
      "SELECT * FROM #postings ORDER BY date, account, number DESC",
      "SELECT date, account, units(position) WHERE year = 2024 ORDER BY units(position) DESC, date",
      `SELECT ${Array.from({ length: 200 }, (_, i) => `meta('k${i}')`).join(", ")} ORDER BY ${Array.from({ length: 20 }, (_, i) => `meta('k${i}')`).join(", ")}`,
    ]) {
      expect(orderByLookupRefusal(query)).toBeUndefined();
    }
  });

  // w31-routine/382: rustledger 0.24.0 took 13.2 s on the first at the cap, and
  // minutes on the others, answering no error.
  it.each<[string, (size: number) => string]>([
    ["x, … ORDER BY y, …", halves("x", "y")],
    ["X, … ORDER BY Y, …", halves("X", "Y")],
    ["Ä, … ORDER BY Ö, …", halves("Ä", "Ö")],
    [
      "number, … ORDER BY units(position), …",
      halves("number", "units(position)"),
    ],
    [
      "x ORDER BY y, …",
      (size) =>
        `SELECT x ORDER BY ${"y, ".repeat(Math.floor((size - 20) / 3))}y`,
    ],
  ])(
    "refuses %s at the size cap, in time that grows with its length",
    async (_, sized) => {
      const { value, ms, limit } = await scaled(CAP, (size) =>
        bqlComplexityRefusal(sized(size)),
      );
      expect(ms).toBeLessThan(limit);
      expect(value).toMatch(/^Query refused: ORDER BY looks up each of its/);
    },
  );
});

describe("the query path", () => {
  beforeEach(() => engineQuery.mockClear());

  const FILES = { "main.bean": "2026-01-01 open Assets:Cash USD\n" };
  const positions = (k: number) =>
    `SELECT number ORDER BY ${Array.from({ length: k }, () => "position").join(", ")}`;

  // A position key is ordered by the parts of stock's sort key, about a
  // dozen keys in its place: within the limit as written, past it as run.
  it("refuses a query the stock ORDER BY keys grow past the limit, before the engine reads it", async () => {
    const query = positions(100);
    expect(orderByLookupRefusal(query)).toBeUndefined();
    expect(orderByLookupRefusal(withStockOrderKeys(query))).toBeDefined();
    const result = await queryLedgerFilesResultInProcess(
      FILES,
      "main.bean",
      query,
    );
    expect(result.errors[0]?.message).toMatch(
      /^Query refused: ORDER BY looks up each of its/,
    );
    expect(result.rows).toEqual([]);
    expect(engineQuery).not.toHaveBeenCalled();
  });

  it("hands the engine a query whose stock keys stay within the limit", async () => {
    const result = await queryLedgerFilesResultInProcess(
      FILES,
      "main.bean",
      positions(2),
    );
    expect(result.errors).toEqual([]);
    expect(engineQuery).toHaveBeenCalledWith(
      expect.stringContaining("length(currency)"),
    );
  });

  it("builds the refusal as the engine path's query error", () => {
    expect(orderByLookupError(listed(2, 2))).toBeUndefined();
    expect(orderByLookupError(atCap("x", "y"))?.errors).toEqual([
      expect.objectContaining({ severity: "error", phase: "query" }),
    ]);
  });
});
