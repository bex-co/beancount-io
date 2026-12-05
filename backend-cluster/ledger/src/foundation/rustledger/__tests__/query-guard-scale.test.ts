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
import { groupByCoverageError } from "../group-by-coverage-guard";
import { integerOverflowError } from "../integer-overflow-guard";
import { inventoryGroupByError } from "../inventory-group-by-guard";
import { joinstrArityError } from "../joinstr-arity-guard";
import { mixedComparisonError } from "../mixed-comparison-guard";
import { ordinalRangeError } from "../ordinal-range-guard";
import { quotedColumnError } from "../quoted-column-guard";
import { functionGapError } from "../stock-function-gaps";
import { parseDateLiteralError } from "../stock-parse-date";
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

const FILES = { "main.bean": "2026-01-01 open Assets:Cash USD\n" };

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
