import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

// The engine refuses each query below with a syntax error, as rustledger
// 0.24.0 does, so the time measured is the query guards' own.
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
        query: () => ({
          columns: [],
          rows: [],
          errors: [
            {
              message: "syntax error at position 34",
              code: null,
              phase: "query",
              hint: null,
              file: null,
              line: null,
              column: null,
              end_line: null,
              end_column: null,
              severity: "error",
            },
          ],
        }),
        free: () => undefined,
      }),
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import { clearScopeError } from "../clear-scope-guard";
import { dateArithmeticError } from "../date-arithmetic-guard";
import { dateLiteralError } from "../date-literal-guard";
import { entryAccountsError } from "../entry-accounts";
import { groupByCoverageError } from "../group-by-coverage-guard";
import { integerOverflowError } from "../integer-overflow-guard";
import { inventoryGroupByError } from "../inventory-group-by-guard";
import { joinstrArityError } from "../joinstr-arity-guard";
import { mixedComparisonError } from "../mixed-comparison-guard";
import { ordinalRangeError } from "../ordinal-range-guard";
import { quotedColumnError } from "../quoted-column-guard";
import { functionGapError } from "../stock-function-gaps";
import { withStockGroupKeys, withStockOrderKeys } from "../stock-group-keys";
import { otherAccountsError } from "../stock-other-accounts";
import { parseDateLiteralError } from "../stock-parse-date";
import { postingAccountsError } from "../stock-posting-accounts";
import { stringConcatError } from "../string-concat-guard";

/**
 * w31/379: the query guards read a query in time that grows with its length
 * alone. Before, an unclosed `'a\'a\'…` string of 32 KB held a worker for
 * 5.3 s on production, and each shape below took from seconds to minutes at
 * the 262,144 bytes backend-v2 lets a query hold (`MAX_BQL_QUERY_BYTES`).
 */
const CAP = 262_144;
const BUDGET_MS = 1000;

/** `head`, then `unit` repeated, then `tail`, `CAP` characters at most. */
const filled = (head: string, unit: string, tail = "") =>
  head +
  unit.repeat(Math.floor((CAP - head.length - tail.length) / unit.length)) +
  tail;

/** `open` nested `depth` times around `core`, each closed by `close`. */
const nested = (head: string, open: string, core: string, close: string) => {
  const depth = Math.floor(
    (CAP - head.length - core.length) / (open.length + close.length),
  );
  return head + open.repeat(depth) + core + close.repeat(depth);
};

function timed<T>(run: () => T): { value: T; ms: number } {
  const started = performance.now();
  const value = run();
  return { value, ms: performance.now() - started };
}

/** `unit` repeated to half the cap: one list of a query that holds two. */
const half = (unit: string) => unit.repeat(Math.floor(CAP / 2 / unit.length));

/** `item(0)`, `item(1)`, … up to `size` characters. */
const numbered = (item: (index: number) => string, size: number) => {
  let text = "";
  for (let index = 0; text.length < size; index += 1) text += item(index);
  return text;
};

const FILES = { "main.bean": "2026-01-01 open Assets:Cash USD\n" };

/** Accounts that repeat on some posting, so the accounts guards read on. */
const REPEATS = () => ({
  byId: new Map([[1, new Map([["Assets:Cash", 2]])]]),
  byAccount: new Map([["Assets:Cash", [1]]]),
});

describe("a query at the size cap", () => {
  it.each([
    [
      "an unclosed '…' full of \\'",
      filled("SELECT date WHERE narration = '", "a\\'"),
    ],
    [
      'an unclosed "…" full of \\"',
      filled('SELECT date WHERE narration = "', 'a\\"'),
    ],
    ["a run of 1.1.1.…", filled("SELECT date WHERE ", "1.")],
  ])("%s reaches the engine's refusal within a second", async (_, query) => {
    expect(query.length).toBeGreaterThan(CAP - 4);
    const started = performance.now();
    const result = await queryLedgerFilesResultInProcess(
      FILES,
      "main.bean",
      query,
    );
    expect(performance.now() - started).toBeLessThan(BUDGET_MS);
    expect(result.errors.map((error) => error.message)).toEqual([
      "syntax error at position 34",
    ]);
  });
});

/**
 * w31/381: the GROUP BY keys and SELECT lists the guards and the stock
 * rewrites read. A key of nested inventory calls read each level's
 * arguments again and recursed once per level: 1.4 s at 64 KB, then a
 * `RangeError` that failed the query in place of the engine's own refusal of
 * the nesting, and at the cap the heap ran out. A key or an item found among
 * the SELECT's items by searching them for each key or item took from 1 to
 * 9 s at the cap, in the inventory, accounts and stock group-key readings.
 */
describe("a query at the size cap, through the guards and rewrites", () => {
  const ENGINE = "syntax error at position 34";
  const units = (core: string) =>
    nested("SELECT date GROUP BY ", "units(", core, ")");
  it.each([
    ["a key of nested units(", units("x"), ENGINE],
    [
      "a key of nested units( over balance",
      units("balance"),
      "GROUP-BY a non-hashable type is not supported: units(units(",
    ],
    [
      "a key of nested (units(",
      nested("SELECT date GROUP BY ", "(units(", "x", "))"),
      ENGINE,
    ],
    [
      "many keys over many items",
      `SELECT ${half("x, ")}x GROUP BY ${half("y, ")}y`,
      ENGINE,
    ],
    [
      "many keys over a subquery's many items",
      `SELECT * FROM (SELECT ${half("x, ")}x) GROUP BY ${half("y, ")}y`,
      ENGINE,
    ],
    [
      // The rewrites read it all; then the engine is spared it (w31/382).
      "many ORDER BY keys over many items",
      `SELECT ${half("x, ")}x ORDER BY ${half("y, ")}y`,
      "Query refused: ORDER BY looks up each of its 43,691 keys",
    ],
    [
      "many accounts items on #entries",
      filled("SELECT ", "accounts, ", "date FROM #entries"),
      ENGINE,
    ],
    [
      "many aliased accounts items on #entries",
      `SELECT ${numbered((index) => `accounts AS a${index}, `, CAP - 32)}date FROM #entries`,
      ENGINE,
    ],
    [
      "many aliased other_accounts items",
      `SELECT ${numbered((index) => `other_accounts AS a${index}, `, CAP - 32)}date`,
      ENGINE,
    ],
    ["many accounts items", filled("SELECT ", "accounts, ", "date"), ENGINE],
  ])("%s reaches its answer within a second", async (_, query, message) => {
    expect(query.length).toBeGreaterThan(CAP - 64);
    const started = performance.now();
    const result = await queryLedgerFilesResultInProcess(
      FILES,
      "main.bean",
      query,
    );
    expect(performance.now() - started).toBeLessThan(BUDGET_MS);
    expect(result.errors[0]?.message.slice(0, message.length)).toBe(message);
  });
});

describe("each query guard at the size cap", () => {
  const today = "2026-12-05";
  it.each<[string, (query: string) => unknown, string]>([
    [
      "block comments that never close",
      dateLiteralError,
      filled("SELECT date ", "/* "),
    ],
    ["digits after a word", integerOverflowError, filled("SELECT x", "1")],
    [
      "zeros inside a decimal",
      integerOverflowError,
      filled("SELECT 1.", "0", "1"),
    ],
    [
      "GROUP BY after GROUP BY",
      ordinalRangeError,
      filled("SELECT x ", "group by "),
    ],
    ["FROM after FROM", clearScopeError, filled("SELECT x ", "from ")],
    ['quoted names full of \\"', quotedColumnError, filled("SELECT ", '"a\\"')],
    ["a run of digits", mixedComparisonError, filled("SELECT ", "1")],
    ["a run of 1-1-…", mixedComparisonError, filled("SELECT ", "1-", "1 == x")],
    ["a run of a.a.…", mixedComparisonError, filled("SELECT ", "a.", "a = 1")],
    ["a run of digits", stringConcatError, filled("SELECT ", "1")],
    ["a run of digits", dateArithmeticError, filled("SELECT ", "1")],
    [
      "GROUP BY after GROUP BY",
      groupByCoverageError,
      filled("SELECT x ", "group by "),
    ],
    [
      "a run of spaces in an item",
      groupByCoverageError,
      filled("SELECT x", " ", "+ y GROUP BY z"),
    ],
    [
      "many items over many keys",
      groupByCoverageError,
      `SELECT ${"x, ".repeat(CAP / 6)}x GROUP BY ${"y, ".repeat(CAP / 6)}y`,
    ],
    [
      "many GROUP BY keys",
      inventoryGroupByError,
      filled("SELECT date GROUP BY ", "x,", "x"),
    ],
    [
      "a key in deep parentheses",
      inventoryGroupByError,
      nested("SELECT date GROUP BY ", "(", "x", ")"),
    ],
    [
      "a key of nested units(",
      inventoryGroupByError,
      nested("SELECT date GROUP BY ", "units(", "x", ")"),
    ],
    [
      "a key of nested units((",
      inventoryGroupByError,
      nested("SELECT date GROUP BY ", "units((", "x", "))"),
    ],
    [
      "an item of nested units( named by many ordinals",
      inventoryGroupByError,
      `SELECT ${"units(".repeat(CAP / 14)}balance${")".repeat(CAP / 14)} GROUP BY ${half("1, ")}1`,
    ],
    [
      "many keys over many items",
      inventoryGroupByError,
      `SELECT ${half("x, ")}x GROUP BY ${half("y, ")}y`,
    ],
    [
      "many keys over a subquery's many items",
      inventoryGroupByError,
      `SELECT * FROM (SELECT ${half("x, ")}x) GROUP BY ${half("y, ")}y`,
    ],
    [
      "many keys over many items",
      withStockGroupKeys,
      `SELECT ${half("x, ")}x GROUP BY ${half("y, ")}y`,
    ],
    [
      "many keys over many items",
      withStockOrderKeys,
      `SELECT ${half("x, ")}x ORDER BY ${half("y, ")}y`,
    ],
    [
      "many accounts items",
      entryAccountsError,
      filled("SELECT ", "accounts, ", "date FROM #entries"),
    ],
    [
      "many aliased accounts items",
      entryAccountsError,
      `SELECT ${numbered((index) => `accounts AS a${index}, `, CAP - 32)}date FROM #entries`,
    ],
    [
      "many ORDER BY ordinals over many accounts items",
      entryAccountsError,
      `SELECT ${half("accounts, ")}date FROM #entries ORDER BY ${half("1, ")}1`,
    ],
    [
      "many aliased other_accounts items",
      (query) => otherAccountsError(query, REPEATS),
      `SELECT ${numbered((index) => `other_accounts AS a${index}, `, CAP - 32)}date`,
    ],
    [
      "many accounts items",
      (query) => postingAccountsError(query, REPEATS),
      filled("SELECT ", "accounts, ", "date"),
    ],
    [
      "nested getitem(open_meta(…))",
      functionGapError,
      nested("SELECT ", "getitem(open_meta(", "a", "), 'k')"),
    ],
    [
      "nested parse_date(",
      (query) => parseDateLiteralError(query, today),
      nested("SELECT ", "parse_date(", "'x'", ")"),
    ],
    [
      "nested joinstr(",
      joinstrArityError,
      nested("SELECT ", "joinstr(", "tags", ")"),
    ],
  ])("%s reads in a second (%#)", (_, guard, query) => {
    expect(query.length).toBeGreaterThan(CAP - 64);
    expect(timed(() => guard(query)).ms).toBeLessThan(BUDGET_MS);
  });

  it("closes no SELECT past the outermost on a stray `)`, instead of filling memory", () => {
    const { value, ms } = timed(() =>
      inventoryGroupByError("SELECT date GROUP BY x))"),
    );
    expect(value).toBeUndefined();
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});
