import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

// The engine refuses each query below with a syntax error, as rustledger
// 0.24.0 does, so the time measured is the query guards' own. It answers the
// probe that tells a ledger it can query (`refusesQueries`, w6/m14). Its
// ledger holds one transaction with a posting for each indented line of the
// source, the rows a query reads.
jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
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
          query: (text: string) => ({
            columns: text === "SELECT date LIMIT 0" ? ["date"] : [],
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
        };
      },
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import { blankCommentsAndStrings } from "../bql-guard-scans";
import { compositeComparisonError } from "../composite-comparison-guard";
import { costColumnError } from "../cost-column-guard";
import { withStockCostLabel } from "../cost-label-column";
import { dateLiteralError } from "../date-literal-guard";
import { groupByCoverageError } from "../group-by-coverage-guard";
import { idColumnError } from "../id-column-guard";
import { integerOverflowError } from "../integer-overflow-guard";
import { inventoryGroupByError } from "../inventory-group-by-guard";
import { joinstrArityError } from "../joinstr-arity-guard";
import { mixedComparisonError } from "../mixed-comparison-guard";
import { ordinalRangeError } from "../ordinal-range-guard";
import { rowWorkError } from "../row-work";
import { selectColumnError } from "../star-columns";
import { withStockDateFields } from "../stock-date-fields";
import { functionGapError, withStockOpenMeta } from "../stock-function-gaps";
import { withStockGroupKeys, withStockOrderKeys } from "../stock-group-keys";
import { withStockIntegerArguments } from "../stock-integer-arguments";
import { withStockMetaComparisons } from "../stock-meta-comparisons";
import {
  nullPriceDateError,
  withStockNullPriceDates,
} from "../stock-null-price-dates";
import { withStockNegation } from "../stock-null-negation";
import { withStockNullSums } from "../stock-null-sums";
import { withStockRoundPlaces } from "../stock-round-places";
import { withStockZeroProducts } from "../stock-zero-products";
import { parseDateLiteralError, withStockParseDate } from "../stock-parse-date";
import { stringConcatError } from "../string-concat-guard";
import { stringOutputError } from "../string-output";
import { valueTargetError } from "../value-target-guard";
import { windowFromError } from "../window-from-guard";
import { grown, SCALE, scaled } from "./growth";

/**
 * w31-routine/379: the query guards read a query in time that grows with its length
 * alone. Before, an unclosed `'a\'a\'…` string of 32 KB held a worker for
 * 5.3 s on production, and each shape below took from seconds to minutes at
 * the 262,144 bytes backend-v2 lets a query hold (`MAX_BQL_QUERY_BYTES`).
 */
const CAP = 262_144;

/** A case's query, `size` characters long at most. */
type Sized = (size: number) => string;

/** `head`, then `unit` repeated, then `tail`. */
const filled =
  (head: string, unit: string, tail = ""): Sized =>
  (size) =>
    head +
    unit.repeat(Math.floor((size - head.length - tail.length) / unit.length)) +
    tail;

/** `open` nested as deep as fits around `core`, each closed by `close`. */
const nested =
  (head: string, open: string, core: string, close: string): Sized =>
  (size) => {
    const depth = Math.floor(
      (size - head.length - core.length) / (open.length + close.length),
    );
    return head + open.repeat(depth) + core + close.repeat(depth);
  };

/**
 * `run` of the case at the cap, timed against the case at a sixteenth of it
 * through `grown`. Time that grows with the length alone grows 9 to 23 times
 * here; the readings w31-routine/379 and w31-routine/381 replaced grew 116 to
 * 570 times. The cases took 40 to 350 ms at the cap on a laptop and three
 * times that on a shared CI runner, where the slowest missed the 1 s budget
 * it met on the laptop.
 */
async function atTheCap<T>(sized: Sized, run: (query: string) => T) {
  const [smaller, query] = [sized(CAP / SCALE), sized(CAP)];
  return {
    query,
    ...(await grown(
      () => run(smaller),
      () => run(query),
    )),
  };
}

/** `unit` repeated to half of `size`: one list of a query that holds two. */
const half = (size: number, unit: string) =>
  unit.repeat(Math.floor(size / 2 / unit.length));

/** `item(0)`, `item(1)`, … up to `size` characters. */
const numbered = (item: (index: number) => string, size: number) => {
  let text = "";
  for (let index = 0; text.length < size; index += 1) text += item(index);
  return text;
};

const FILES = { "main.bean": "2026-01-01 open Assets:Cash USD\n" };

/** A ledger of 1,000 postings, two to a transaction. */
const POSTINGS = {
  "main.bean": [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Income:Salary USD",
    ...Array.from(
      { length: 500 },
      () => '2026-01-02 * "Pay"\n  Assets:Cash 10 USD\n  Income:Salary\n',
    ),
  ].join("\n"),
};

/** A ledger's longest values, past the short ones the request thread reads. */
const WIDE = () => ({ text: 4096, held: 4096 });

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
  ])("%s reaches the engine's refusal in linear time", async (_, sized) => {
    const { query, value, ms, limit } = await atTheCap(sized, (text) =>
      queryLedgerFilesResultInProcess(FILES, "main.bean", text),
    );
    expect(query.length).toBeGreaterThan(CAP - 4);
    expect(ms).toBeLessThan(limit);
    expect(value.errors.map((error) => error.message)).toEqual([
      "syntax error at position 34",
    ]);
  });
});

/** w6/m14: the scan for a lot whose cost number is left out. */
describe("a query over a ledger with a long broken line", () => {
  it.each([
    ["a run of {", "{"],
    ["a run of {#", "{#"],
    ['an unclosed "…" full of \\"', '\\"'],
  ])("%s is read in linear time", async (_, unit) => {
    const { value, ms, limit } = await scaled(50_000, (size) =>
      queryLedgerFilesResultInProcess(
        {
          "main.bean": `${FILES["main.bean"]}; {}\n${unit.startsWith("{") ? "" : '"'}${unit.repeat(size / unit.length)}`,
        },
        "main.bean",
        "SELECT cost(position)",
      ),
    );
    expect(ms).toBeLessThan(limit);
    expect(value.errors).not.toEqual([]);
  });
});

/**
 * w31-routine/381: the GROUP BY keys and SELECT lists the guards and the stock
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
  it.each<[string, Sized, string]>([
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
      (size) => `SELECT ${half(size, "x, ")}x GROUP BY ${half(size, "y, ")}y`,
      ENGINE,
    ],
    [
      "many keys over a subquery's many items",
      (size) =>
        `SELECT * FROM (SELECT ${half(size, "x, ")}x) GROUP BY ${half(size, "y, ")}y`,
      ENGINE,
    ],
    [
      // The rewrites read it all; then the engine is spared it (w31-routine/382).
      "many ORDER BY keys over many items",
      (size) => `SELECT ${half(size, "x, ")}x ORDER BY ${half(size, "y, ")}y`,
      "Query refused: ORDER BY looks up each of its 43,691 keys",
    ],
    [
      // Each * stands for the subquery's 43,691 columns: the engine is spared
      // building them all (w31-routine/383).
      "many * items over a subquery's many items",
      (size) =>
        `SELECT ${half(size, "*, ")}* FROM (SELECT ${half(size, "x, ")}x)`,
      "Query refused: a SELECT asks for 1,908,903,481 columns",
    ],
    [
      "many accounts items on #entries",
      filled("SELECT ", "accounts, ", "date FROM #entries"),
      ENGINE,
    ],
    [
      "many aliased accounts items on #entries",
      (size) =>
        `SELECT ${numbered((index) => `accounts AS a${index}, `, size - 32)}date FROM #entries`,
      ENGINE,
    ],
    [
      "many aliased other_accounts items",
      (size) =>
        `SELECT ${numbered((index) => `other_accounts AS a${index}, `, size - 32)}date`,
      ENGINE,
    ],
    ["many accounts items", filled("SELECT ", "accounts, ", "date"), ENGINE],
  ])("%s reaches its answer in linear time", async (_, sized, message) => {
    const { query, value, ms, limit } = await atTheCap(sized, (text) =>
      queryLedgerFilesResultInProcess(FILES, "main.bean", text),
    );
    expect(query.length).toBeGreaterThan(CAP - 64);
    expect(ms).toBeLessThan(limit);
    expect(value.errors[0]?.message.slice(0, message.length)).toBe(message);
  });

  // The engine is spared the work of a query on each of a ledger's 1,000
  // postings: 43,000 columns trapped rustledger 0.24.0 after 45 s, and
  // 52,000 GROUP BY keys took 4.8 s and 2.1 GB (w31-routine/384); it compares each
  // row with every element of an IN (…) list, 18.8 s for 52,000 elements
  // over 5,000 postings (w31-routine/385).
  it.each<[string, Sized]>([
    ["many columns over a ledger's rows", filled("SELECT ", "date, ", "date")],
    [
      "many GROUP BY keys over a ledger's rows",
      filled("SELECT date, count(date) GROUP BY ", "date, ", "date"),
    ],
    [
      "a * over a subquery's many columns over a ledger's rows",
      filled("SELECT * FROM (SELECT ", "date, ", "date)"),
    ],
    [
      "a long IN (…) list in WHERE over a ledger's rows",
      filled("SELECT date WHERE account IN (", "'x', ", "'x')"),
    ],
    [
      "a long IN (…) list in HAVING over a ledger's rows",
      filled(
        "SELECT account, count(date) GROUP BY account HAVING account IN (",
        "'x', ",
        "'x')",
      ),
    ],
    [
      "a long IN (…) list in a SELECT item over a ledger's rows",
      filled("SELECT account IN (", "'x', ", "'x')"),
    ],
    [
      "a long IN (…) list in a JOURNAL's FROM over a ledger's rows",
      filled("JOURNAL 'Assets' FROM account IN (", "'x', ", "'x')"),
    ],
    [
      "many arguments of a call over a ledger's rows",
      filled("SELECT coalesce(", "NULL, ", "account)"),
    ],
  ])("%s reaches its refusal in linear time", async (_, sized) => {
    const { query, value, ms, limit } = await atTheCap(sized, (text) =>
      queryLedgerFilesResultInProcess(POSTINGS, "main.bean", text),
    );
    expect(query.length).toBeGreaterThan(CAP - 64);
    expect(ms).toBeLessThan(limit);
    expect(value.errors[0]?.message).toMatch(
      /^Query refused: it does [\d,]+ units of work on each row it reads, and this ledger's tables hold up to 1,000 rows/,
    );
  });
});

/**
 * w31-routine/386: a call whose string can pass what a worker holds is refused
 * before the engine builds it: `subst('', '<40,000 × x>', '<40,000 × y>')`,
 * 80 KB, built 1.6 GB and trapped rustledger 0.24.0, and thirty nested
 * `subst('.+', '$0$0', …)` around a column trapped it after 12 s. Calls
 * that each build little are refused, over a ledger's rows, for what they
 * build together on each row.
 */
describe("a query of string calls at the size cap", () => {
  const BUILDS =
    /^Query refused: its (subst|upper|joinstr)\(\) at position \d+ can build a string of up to [\d,]+ bytes on each row/;
  it.each<[string, Sized, RegExp]>([
    [
      "a subst() of two long literals",
      (size) =>
        `SELECT subst('', '${half(size - 32, "x")}', '${half(size - 32, "y")}')`,
      BUILDS,
    ],
    [
      "a subst() of a long replacement over a column",
      filled("SELECT subst('', '", "x", "', narration)"),
      BUILDS,
    ],
    [
      "nested subst() around a column",
      nested("SELECT ", "subst('.+', '$0$0', ", "narration", ")"),
      BUILDS,
    ],
    [
      "nested upper() around a literal",
      nested("SELECT ", "upper(", "'x'", ")"),
      BUILDS,
    ],
    [
      "SELECTs nested, each a subst() of the one inside",
      nested(
        "",
        "SELECT subst('.+', '$0$0', s) AS s FROM (",
        "SELECT narration AS s",
        ")",
      ),
      BUILDS,
    ],
    [
      "many subst() calls over a ledger's rows",
      filled("SELECT ", "subst('', 'xx', narration), ", "date"),
      /^Query refused: it does [\d,]+ units of work on each row it reads, and this ledger's tables hold up to 1,000 rows/,
    ],
  ])("%s reaches its refusal in linear time", async (_, sized, message) => {
    const { query, value, ms, limit } = await atTheCap(sized, (text) =>
      queryLedgerFilesResultInProcess(POSTINGS, "main.bean", text),
    );
    expect(query.length).toBeGreaterThan(CAP - 64);
    expect(ms).toBeLessThan(limit);
    expect(value.errors[0]?.message).toMatch(message);
  });
});

describe("each query guard at the size cap", () => {
  const today = "2026-12-05";
  it.each<[string, (query: string) => unknown, Sized]>([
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
    ["a run of digits", mixedComparisonError, filled("SELECT ", "1")],
    ["a run of 1-1-…", mixedComparisonError, filled("SELECT ", "1-", "1 == x")],
    ["a run of a.a.…", mixedComparisonError, filled("SELECT ", "a.", "a = 1")],
    [
      "deep parentheses around an IN operand",
      mixedComparisonError,
      (size) =>
        `${nested("SELECT ", "(", "date", ")")(size - 16)} IN (2026-08-28)`,
    ],
    [
      "deep parentheses around an IN element",
      mixedComparisonError,
      (size) =>
        `${nested("SELECT date IN (", "(", "2026-08-28", ")")(size - 1)})`,
    ],
    [
      "deep parentheses around a boolean predicate",
      mixedComparisonError,
      (size) => `${nested("SELECT ", "(", "1 = 1", ")")(size - 8)} = TRUE`,
    ],
    [
      "many parenthesized IN elements",
      mixedComparisonError,
      filled("SELECT date WHERE date IN (", "('2026-01-01'), ", "2026-01-01)"),
    ],
    [
      "many sequential parenthesized IN lists",
      mixedComparisonError,
      filled("SELECT date WHERE ", "(date) IN (2026-01-01) AND ", "true"),
    ],
    [
      "a run of 1.1.1.… before IN",
      mixedComparisonError,
      filled("SELECT date WHERE ", "1.", "1 IN ('a')"),
    ],
    [
      "deep unclosed parentheses",
      mixedComparisonError,
      filled("SELECT ", "(", "date = 2026-01-01"),
    ],
    [
      "deep parentheses around a column",
      compositeComparisonError,
      (size) =>
        `${nested("SELECT ", "(", "account", ")")(size - 12)} = (account)`,
    ],
    [
      "deep nested composite calls",
      compositeComparisonError,
      (size) => `${nested("SELECT ", "units(", "position", ")")(size - 4)} = 0`,
    ],
    [
      "deep unclosed parentheses",
      compositeComparisonError,
      filled("SELECT ", "(", "account = account"),
    ],
    [
      "a run of a.a.…",
      compositeComparisonError,
      filled("SELECT ", "a.", "a = 1"),
    ],
    ["a run of digits", stringConcatError, filled("SELECT ", "1")],
    [
      "deep parentheses around a column",
      stringConcatError,
      (size) => `${nested("SELECT ", "(", "1", ")")(size - 8)} + (2)`,
    ],
    [
      "deep nested upper() calls",
      stringConcatError,
      (size) => `${nested("SELECT ", "upper(", "payee", ")")(size - 6)} + 1`,
    ],
    [
      "deep unclosed parentheses",
      stringConcatError,
      filled("SELECT ", "(", "1 + 2"),
    ],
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
      (size) =>
        `SELECT ${"x, ".repeat(size / 6)}x GROUP BY ${"y, ".repeat(size / 6)}y`,
    ],
    [
      "deep parentheses around a SELECT column and GROUP BY key",
      groupByCoverageError,
      (size) =>
        `${nested("SELECT ", "(", "date", ")")(Math.floor(size / 2))} ${nested("GROUP BY ", "(", "date", ")")(Math.floor(size / 2))}`,
    ],
    [
      "deeply nested grouped subqueries",
      groupByCoverageError,
      nested(
        "",
        "SELECT account, count(*) FROM (",
        "SELECT account FROM postings",
        ") GROUP BY account",
      ),
    ],
    [
      "many shadowed AS aliases with block comments",
      groupByCoverageError,
      (size) =>
        `SELECT date, ${'/* c */ account AS "date", '.repeat(Math.floor(size / 27))}sum(position) GROUP BY date`,
    ],
    [
      "many expression targets over many expression keys (w31-routine/632)",
      groupByCoverageError,
      (size) =>
        `SELECT ${half(size, "month(date) + 1, ")}x GROUP BY ${half(size, "year(date), ")}y`,
    ],
    [
      "a deep call target over a deep call key (w31-routine/632)",
      groupByCoverageError,
      (size) =>
        `${nested("SELECT ", "f(", "date", ")")(Math.floor(size / 2))} ${nested("GROUP BY ", "g(", "date", ")")(Math.floor(size / 2))}`,
    ],
    [
      "a deep call target over keys of every depth (w31-routine/632)",
      groupByCoverageError,
      (size) => {
        const depth = Math.floor(Math.sqrt(size / 2));
        const keys = Array.from(
          { length: depth },
          (_, at) => `${"f(".repeat(at + 1)}x${")".repeat(at + 1)}`,
        );
        return `${nested("SELECT ", "f(", "date", ")")(Math.floor(size / 2))} GROUP BY ${keys.join(", ")}`;
      },
    ],
    [
      "many columns beside an aggregate (w31-routine/632)",
      groupByCoverageError,
      filled("SELECT sum(number)", " + number", " GROUP BY account"),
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
      (size) =>
        `SELECT ${"units(".repeat(size / 14)}balance${")".repeat(size / 14)} GROUP BY ${half(size, "1, ")}1`,
    ],
    [
      "many keys over many items",
      inventoryGroupByError,
      (size) => `SELECT ${half(size, "x, ")}x GROUP BY ${half(size, "y, ")}y`,
    ],
    [
      "many keys over a subquery's many items",
      inventoryGroupByError,
      (size) =>
        `SELECT * FROM (SELECT ${half(size, "x, ")}x) GROUP BY ${half(size, "y, ")}y`,
    ],
    [
      "deeply nested subqueries with wildcard after shadowed alias (w31-routine/610)",
      inventoryGroupByError,
      (size) =>
        `${nested("", "SELECT account AS balance, * FROM (", "SELECT account, balance", ")")(size - 18)} GROUP BY balance`,
    ],
    [
      "many keys over many items",
      withStockGroupKeys,
      (size) => `SELECT ${half(size, "x, ")}x GROUP BY ${half(size, "y, ")}y`,
    ],
    [
      "many aliased ORDER BY keys over a DISTINCT item",
      withStockGroupKeys,
      (size) =>
        `SELECT DISTINCT units(${" ".repeat(Math.floor(size / 2))}position) AS u ORDER BY ${"u, ".repeat(Math.floor(size / 6))}u`,
    ],
    [
      "many keys over many items",
      withStockOrderKeys,
      (size) => `SELECT ${half(size, "x, ")}x ORDER BY ${half(size, "y, ")}y`,
    ],
    [
      "many * items over a subquery's many items",
      selectColumnError,
      (size) =>
        `SELECT ${half(size, "*, ")}* FROM (SELECT ${half(size, "x, ")}x)`,
    ],
    [
      "many * items over nested subqueries",
      selectColumnError,
      (size) =>
        `SELECT ${"*, ".repeat(size / 9)}* FROM (SELECT ${"*, ".repeat(size / 9)}* FROM (SELECT ${"x, ".repeat(size / 9)}x))`,
    ],
    [
      "many columns over a ledger's rows",
      (query) => rowWorkError(query, () => 1000),
      filled("SELECT ", "date, ", "date"),
    ],
    [
      "many GROUP BY and ORDER BY keys over a ledger's rows",
      (query) => rowWorkError(query, () => 1000),
      (size) =>
        `SELECT date GROUP BY ${half(size, "y, ")}y ORDER BY ${half(size, "z, ")}z`,
    ],
    [
      "many * items over nested subqueries over a ledger's rows",
      (query) => rowWorkError(query, () => 1000),
      (size) =>
        `SELECT ${"*, ".repeat(size / 9)}* FROM (SELECT ${"*, ".repeat(size / 9)}* FROM (SELECT ${"x, ".repeat(size / 9)}x))`,
    ],
    [
      "a long IN (…) list over a ledger's rows",
      (query) => rowWorkError(query, () => 1000),
      filled("SELECT date WHERE account IN (", "'x', ", "'x')"),
    ],
    [
      "IN (…) lists of dates over a ledger's rows",
      (query) => rowWorkError(query, () => 1000),
      filled("SELECT date WHERE date IN (", "2026-01-01, ", "2026-01-01)"),
    ],
    [
      "many long literals over a ledger's rows",
      (query) => rowWorkError(query, () => 1000),
      filled("SELECT date WHERE payee IN (", `'${"x".repeat(80)}', `, "'x')"),
    ],
    [
      "a long string literal over a ledger's rows",
      (query) => rowWorkError(query, () => 5000),
      filled("SELECT '", "x", "'"),
    ],
    [
      "a run of digits over a ledger's rows",
      (query) => rowWorkError(query, () => 1000),
      filled("SELECT ", "1"),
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
    [
      "deep parentheses around a value() target",
      (query) => valueTargetError(query, () => new Set(["USD"])),
      (size) =>
        `${nested("SELECT value(position, ", "(", "'USD'", ")")(size - 1)})`,
    ],
    [
      "nested parenthesized value() calls",
      (query) => valueTargetError(query, () => new Set(["USD"])),
      nested("SELECT ", "value(position, (", "'USD'", "))"),
    ],
    [
      "nested subst( around a column",
      (query) => stringOutputError(query, WIDE),
      nested("SELECT ", "subst('.+', '$0$0', ", "narration", ")"),
    ],
    [
      "deep parentheses inside upper(",
      (query) => stringOutputError(query, WIDE),
      (size) => `${nested("SELECT upper(", "(", "'x'", ")")(size - 1)})`,
    ],
    [
      "many arguments of joinstr(",
      (query) => stringOutputError(query, WIDE),
      filled("SELECT joinstr(", "narration, ", "payee)"),
    ],
    [
      "many subst( calls",
      (query) => stringOutputError(query, WIDE),
      filled("SELECT ", "subst('', 'x', payee), ", "date"),
    ],
    [
      "literals with nothing between them inside upper(",
      (query) => stringOutputError(query, WIDE),
      filled("SELECT upper('", "x''", "x')"),
    ],
    [
      "SELECTs nested, each a subst( of the one inside",
      (query) => stringOutputError(query, WIDE),
      nested(
        "",
        "SELECT subst('.+', '$0$0', s) AS s FROM (",
        "SELECT narration AS s",
        ")",
      ),
    ],
    [
      "many subst( calls over a ledger's rows",
      (query) => rowWorkError(query, () => 1000),
      filled("SELECT ", "subst('', 'xx', narration), ", "date"),
    ],
    [
      "deep parentheses in windowFromError",
      windowFromError,
      (size) =>
        `${nested("SELECT ", "(", "date", ")")(size - 16)} FROM entries`,
    ],
    [
      "deep nested calls in windowFromError",
      windowFromError,
      (size) =>
        `${nested("SELECT ", "str(", "date", ")")(size - 16)} FROM entries`,
    ],
    [
      "many AS from aliases in windowFromError",
      windowFromError,
      filled("SELECT ", "date AS from, ", "row_number() OVER () FROM entries"),
    ],
    [
      "deep parentheses around id in GROUP BY (idColumnError)",
      idColumnError,
      nested("SELECT count(*) FROM postings GROUP BY ", "(", "id", ")"),
    ],
    [
      "deep parentheses around id inside count() (idColumnError)",
      idColumnError,
      (size) => `${nested("SELECT count(", "(", "id", ")")(size - 1)})`,
    ],
    [
      "deep open parens with many count((id)) calls (idColumnError)",
      idColumnError,
      (size) => {
        const opens = Math.floor(size / 4);
        const unit = "count((id)) + ";
        const reps = Math.floor((size - 2 * opens - 32) / unit.length);
        return `SELECT ${"(".repeat(opens)}${unit.repeat(reps)}count((id))${")".repeat(opens)}`;
      },
    ],
    [
      "deeply nested FROM (SELECT (id)) subqueries (idColumnError)",
      idColumnError,
      nested("SELECT count(id) ", "FROM (SELECT (id) ", "", ")"),
    ],
    // w31-routine/540: single-pass blankCommentsAndStrings stays linear on 262 KB
    // unclosed quotes, trailing backslashes, and comment-delimiter runs.
    [
      "unclosed quote full of /* (blankCommentsAndStrings)",
      blankCommentsAndStrings,
      filled("SELECT '", "/* "),
    ],
    [
      "unclosed quote full of backslashes (blankCommentsAndStrings)",
      blankCommentsAndStrings,
      filled("SELECT '", "\\\\"),
    ],
    [
      "unclosed block comment full of quotes (blankCommentsAndStrings)",
      blankCommentsAndStrings,
      filled("SELECT /* ", "'"),
    ],
    [
      "alternating '/*' and '*/' literals (blankCommentsAndStrings)",
      blankCommentsAndStrings,
      filled("SELECT ", "'/*', '*/', ", "1"),
    ],
    [
      "many trailing-backslash literals (blankCommentsAndStrings)",
      blankCommentsAndStrings,
      filled("SELECT ", "'\\', ", "1"),
    ],
    [
      "many block comments containing quotes (blankCommentsAndStrings)",
      blankCommentsAndStrings,
      filled("SELECT ", "/* ' */ ", "1"),
    ],
    [
      "keepOffsets on many trailing-backslash literals and comments (blankCommentsAndStrings)",
      (query) => blankCommentsAndStrings(query, true),
      filled("SELECT ", "'\\', /* ' */ ", "1"),
    ],
    // w31-routine/541: iterative, memoized inventoryCalls stays linear and
    // stack-safe on deep/wide coalesce(...) and nested coalesce(b, b) subqueries.
    // w31-routine/542: iterative, memoized inventoryGroupByError stays linear
    // and stack-safe on deep/wide coalesce(...) and nested coalesce(b, b) subqueries.
    [
      "deep nested coalesce around balance (inventoryGroupByError)",
      inventoryGroupByError,
      nested("SELECT date GROUP BY ", "coalesce(NULL, ", "balance", ")"),
    ],
    [
      "deep nested coalesce around tags (inventoryGroupByError)",
      inventoryGroupByError,
      nested("SELECT date GROUP BY ", "coalesce(NULL, ", "tags", ")"),
    ],
    [
      "deep nested coalesce around a scalar (inventoryGroupByError)",
      inventoryGroupByError,
      nested("SELECT date GROUP BY ", "coalesce(NULL, ", "payee", ")"),
    ],
    [
      "many coalesce arguments ending in balance (inventoryGroupByError)",
      inventoryGroupByError,
      filled("SELECT date GROUP BY coalesce(", "NULL, ", "balance)"),
    ],
    [
      "many coalesce arguments ending in tags (inventoryGroupByError)",
      inventoryGroupByError,
      filled("SELECT date GROUP BY coalesce(", "NULL, ", "tags)"),
    ],
    [
      "deeply nested FROM (SELECT coalesce(b, b) AS b) over balance (inventoryGroupByError)",
      inventoryGroupByError,
      nested(
        "SELECT b, count(*) ",
        "FROM (SELECT coalesce(b, b) AS b ",
        "FROM (SELECT balance AS b)",
        ") GROUP BY b",
      ),
    ],
    [
      "deeply nested FROM (SELECT coalesce(t, t) AS t) over tags (inventoryGroupByError)",
      inventoryGroupByError,
      nested(
        "SELECT t, count(*) ",
        "FROM (SELECT coalesce(t, t) AS t ",
        "FROM (SELECT tags AS t)",
        ") GROUP BY t",
      ),
    ],
    [
      "deeply nested FROM (SELECT coalesce(p, p) AS p) over payee (inventoryGroupByError)",
      inventoryGroupByError,
      nested(
        "SELECT p, count(*) ",
        "FROM (SELECT coalesce(p, p) AS p ",
        "FROM (SELECT payee AS p)",
        ") GROUP BY p",
      ),
    ],
    [
      "deeply parenthesized scalar SELECT item named by many ordinals (inventoryGroupByError)",
      inventoryGroupByError,
      (size) => {
        const depth = Math.floor((size - 40) / 4);
        return `SELECT ${"(".repeat(depth)}payee${")".repeat(depth)} GROUP BY ${half(size - 24, "1, ")}1`;
      },
    ],
    // w31-routine/543: paren-unwrapping stock rewrites stay strictly linear on
    // 262 KB deeply parenthesized arguments and nested parenthesized calls.
    [
      "deep parentheses around a parse_date() literal (parseDateLiteralError)",
      (query) => parseDateLiteralError(query, today),
      (size) =>
        `${nested("SELECT parse_date(", "(", "'12/31/25'", ")")(size - 1)})`,
    ],
    [
      "deep parentheses around a parse_date() literal (withStockParseDate)",
      (query) => withStockParseDate(query, today),
      (size) =>
        `${nested("SELECT parse_date(", "(", "'12/31/25'", ")")(size - 1)})`,
    ],
    [
      "nested parenthesized parse_date() calls (withStockParseDate)",
      (query) => withStockParseDate(query, today),
      nested("SELECT ", "parse_date((", "'12/31/25'", "))"),
    ],
    [
      "deep parentheses around a date_part() field (withStockDateFields)",
      withStockDateFields,
      (size) =>
        `${nested("SELECT date_part(", "(", "'isodow'", ")")(size - 8)}, date)`,
    ],
    [
      "deep parentheses around open_meta() inside getitem() (withStockOpenMeta)",
      withStockOpenMeta,
      (size) =>
        `${nested("SELECT getitem(", "(", "open_meta(account)", ")")(size - 8)}, 'k')`,
    ],
    [
      "nested parenthesized getitem((open_meta(...))) calls (functionGapError)",
      functionGapError,
      nested("SELECT ", "getitem((open_meta(", "a", ")), 'k')"),
    ],
    // w31-routine/641: each argument is typed once, up to a length and a
    // budget, and a nest of negative root() counts stops at a depth.
    [
      "substr() positions nested in each other (withStockIntegerArguments)",
      withStockIntegerArguments,
      nested("SELECT ", "substr(narration, 0, length(", "narration", ") - 1)"),
    ],
    [
      "many computed root() counts (withStockIntegerArguments)",
      withStockIntegerArguments,
      filled("SELECT 1", ", root(account, year(date) - 2014)"),
    ],
    [
      "deep parentheses around a root() count (withStockIntegerArguments)",
      withStockIntegerArguments,
      (size) =>
        `${nested("SELECT root(account, ", "(", "1 + 1", ")")(size - 1)})`,
    ],
    [
      "negative root() counts nested in each other (withStockIntegerArguments)",
      withStockIntegerArguments,
      nested("SELECT ", "root(", "account", ", -1)"),
    ],
    // w31-routine/643: each date is copied once, up to a length and a
    // budget, and each convert() amount is typed up to a length and a budget.
    [
      "getprice() calls nested in each other's dates (withStockNullPriceDates)",
      withStockNullPriceDates,
      nested("SELECT ", "getprice('A', 'B', ", "cost_date", ")"),
    ],
    [
      "many getprice() calls (withStockNullPriceDates)",
      withStockNullPriceDates,
      filled("SELECT 1", ", getprice(currency, 'USD', cost_date)"),
    ],
    [
      "convert() amounts nested in each other (withStockNullPriceDates)",
      withStockNullPriceDates,
      nested("SELECT ", "convert(", "units(position)", ", 'USD', cost_date)"),
    ],
    [
      "convert() inventories nested in each other (nullPriceDateError)",
      (query) =>
        nullPriceDateError(query, () => ({
          columns: [],
          rows: [],
          errors: [],
        })),
      nested("SELECT ", "convert(sum(", "position", "), 'USD', cost_date)"),
    ],
    // w31-routine/651: each sign reads its operand once, a run of signs up to
    // a depth, and a text with more signs than the rewrite holds is left.
    [
      "many minus signs (withStockNegation)",
      withStockNegation,
      filled("SELECT 1", ", -cost_number"),
    ],
    [
      "minus signs nested in each other's parentheses (withStockNegation)",
      withStockNegation,
      nested("SELECT ", "-(", "cost_number", ")"),
    ],
    [
      "runs of minus signs (withStockNegation)",
      withStockNegation,
      filled("SELECT ", "-"),
    ],
    [
      "minus signs before long dotted names (withStockNegation)",
      withStockNegation,
      filled("SELECT 1", ", -a.b.c.d.e.f.g.h"),
    ],
    // w31-routine/652: each sum's argument is read once, calls and
    // subqueries to a depth, and a text with more sums than the rewrite holds
    // is left.
    [
      "many sums of NULLs (withStockNullSums)",
      withStockNullSums,
      filled("SELECT 1", ", sum(cost_number)"),
    ],
    [
      "a sum of a long arithmetic chain (withStockNullSums)",
      withStockNullSums,
      filled("SELECT sum(cost_number", " + -cost_number", ")"),
    ],
    [
      "a sum of calls nested in each other (withStockNullSums)",
      withStockNullSums,
      nested("SELECT sum(", "abs(-(", "cost_number", "))"),
    ],
    [
      "a sum of a column many subqueries deep (withStockNullSums)",
      withStockNullSums,
      nested("SELECT sum(c) ", "FROM (SELECT c ", "", ")"),
    ],
    // w31-routine/653: each round's value is read to a depth, a subquery's
    // column once, and a text with more rounds than the rewrite holds is left.
    [
      "many rounds of a decimal (withStockRoundPlaces)",
      withStockRoundPlaces,
      filled("SELECT 1", ", round(number, 2)"),
    ],
    [
      "a round of a long arithmetic chain (withStockRoundPlaces)",
      withStockRoundPlaces,
      filled("SELECT round(number", " * -number", ", 2)"),
    ],
    [
      "rounds nested in each other (withStockRoundPlaces)",
      withStockRoundPlaces,
      nested("SELECT ", "round(abs(", "number", "), 2)"),
    ],
    [
      "a round of a column many subqueries deep (withStockRoundPlaces)",
      withStockRoundPlaces,
      nested("SELECT round(c, 2) ", "FROM (SELECT c ", "", ")"),
    ],
    // w31-routine/654: each chain's factors are read once, a run of signs to
    // a bound, and a text whose rewrite passes its budget is left.
    [
      "many products of a decimal (withStockZeroProducts)",
      withStockZeroProducts,
      filled("SELECT 1", ", number * 2"),
    ],
    [
      "a long product of decimals (withStockZeroProducts)",
      withStockZeroProducts,
      filled("SELECT number", " * number"),
    ],
    [
      "quotients and products in turn (withStockZeroProducts)",
      withStockZeroProducts,
      filled("SELECT number", " / 2 * number"),
    ],
    [
      "a run of signs after a product (withStockZeroProducts)",
      withStockZeroProducts,
      filled("SELECT number * ", "-", "2"),
    ],
    [
      "products nested in each other (withStockZeroProducts)",
      withStockZeroProducts,
      nested("SELECT ", "abs(", "number * 2", ") * 2"),
    ],
    [
      "a product of a column many subqueries deep (withStockZeroProducts)",
      withStockZeroProducts,
      nested("SELECT c * 2 ", "FROM (SELECT c ", "", ")"),
    ],
    // w31-routine/544: clause/scope-aware selectScopes stays strictly linear on
    // 262 KB keyword-alias lists and deep parenthesized select references.
    [
      "many AS from / AS select aliases (inventoryGroupByError)",
      inventoryGroupByError,
      filled("SELECT ", "a AS from, b AS select, ", "balance GROUP BY 1"),
    ],
    [
      "deep parentheses around select reference (inventoryGroupByError)",
      inventoryGroupByError,
      (size) =>
        `${nested("SELECT ", "(", "select", ")")(size - 16)} GROUP BY 1`,
    ],
    // w31-routine/546: selectScopes-backed cost-label-column and stock-group-keys
    // stay strictly linear on 262 KB keyword-alias lists and deep ORDER BY parens.
    [
      "many AS from / AS select aliases (withStockCostLabel)",
      withStockCostLabel,
      filled("SELECT ", "a AS from, b AS select, ", "cost_label LIMIT 1"),
    ],
    [
      "deep parentheses around cost_label in ORDER BY (withStockCostLabel)",
      withStockCostLabel,
      nested("SELECT cost_label ORDER BY ", "(", "cost_label", ")"),
    ],
    [
      "many AS from / AS select aliases (withStockGroupKeys)",
      withStockGroupKeys,
      filled(
        "SELECT ",
        "a AS from, b AS select, ",
        "number, count(*) GROUP BY from, number",
      ),
    ],
    [
      "many AS from / AS select aliases (withStockOrderKeys)",
      withStockOrderKeys,
      filled(
        "SELECT ",
        "a AS from, b AS select, ",
        "units(position) ORDER BY units(position) DESC LIMIT 3",
      ),
    ],
    // w31-routine/547: selectScopes-backed costColumnError and idColumnError
    // stay strictly linear on 262 KB keyword-alias lists and block comments.
    [
      "many AS group / AS from aliases (costColumnError)",
      costColumnError,
      filled(
        "SELECT 1 AS cost, ",
        "account AS group, account AS from, ",
        "cost LIMIT 1",
      ),
    ],
    [
      "many block comments containing quotes (costColumnError)",
      costColumnError,
      filled("SELECT ", "/* ' */ ", "cost LIMIT 1"),
    ],
    [
      "many AS group / AS from aliases (idColumnError)",
      idColumnError,
      filled(
        "SELECT ",
        "account AS group, account AS from, ",
        "count(*) GROUP BY from, id LIMIT 1",
      ),
    ],
    // w31-routine/548: role-aware keyLists stays strictly linear on 262 KB
    // `limit` / `having` key lists and repeated lookahead candidates.
    [
      "many limit / having keys in GROUP BY (ordinalRangeError)",
      ordinalRangeError,
      filled("SELECT x GROUP BY ", "limit, having, ", "9007199254740993"),
    ],
    [
      "many non-clause limit / having lookaheads in GROUP BY (ordinalRangeError)",
      ordinalRangeError,
      filled(
        "SELECT x GROUP BY ",
        "a limit a, a having , ",
        "9007199254740993",
      ),
    ],
    [
      "many limit / having keys in ORDER BY (ordinalRangeError)",
      ordinalRangeError,
      filled(
        "SELECT x ORDER BY ",
        "limit DESC, having ASC, ",
        "9223372036854775808",
      ),
    ],
    // w31-routine/612: scoped AS alias shadowing stays strictly linear on
    // 262 KB nested subqueries, deeply parenthesized identity aliases, and
    // many HAVING alias references across all three guards.
    [
      "deeply nested subqueries with AS id shadow (idColumnError)",
      idColumnError,
      (size) =>
        `${nested("", "SELECT * FROM (", "SELECT 'abc' AS id", ")")(size - 16)} WHERE id = 'abc'`,
    ],
    [
      "deeply nested subqueries with AS date shadow (mixedComparisonError)",
      mixedComparisonError,
      (size) =>
        `${nested("", "SELECT * FROM (", "SELECT 1 AS date", ")")(size - 15)} WHERE date = 1`,
    ],
    [
      "deeply nested subqueries with AS tags shadow (compositeComparisonError)",
      compositeComparisonError,
      (size) =>
        `${nested("", "SELECT * FROM (", "SELECT 1 AS tags", ")")(size - 18)} WHERE tags = tags`,
    ],
    [
      "deeply parenthesized identity AS date with many HAVING refs (mixedComparisonError)",
      mixedComparisonError,
      (size) => {
        const depth = Math.floor((size - 80) / 4);
        return `SELECT ${"(".repeat(depth)}date${")".repeat(depth)} AS date, count(*) GROUP BY date HAVING ${half(size - 80, "date = 2026-01-01 AND ")}date = 2026-01-01`;
      },
    ],
    [
      "many HAVING alias references (compositeComparisonError)",
      compositeComparisonError,
      filled(
        "SELECT 1 AS tags, count(*) GROUP BY tags HAVING ",
        "tags = 1 AND ",
        "tags = 1",
      ),
    ],
    // w31-routine/615: bottom-up subquery metadata propagation stays strictly
    // linear and stack-safe at 262 KB across deep `SELECT *` chains and
    // per-level comparisons.
    [
      "deeply nested SELECT * over entry_meta (withStockMetaComparisons)",
      withStockMetaComparisons,
      (size) =>
        `${nested("", "SELECT * FROM (", "SELECT date, entry_meta('num') AS m", ")")(size - 14)} WHERE m = '5'`,
    ],
    [
      "deeply nested SELECT * with WHERE m = '5' at every level (withStockMetaComparisons)",
      withStockMetaComparisons,
      nested(
        "",
        "SELECT * FROM (",
        "SELECT date, entry_meta('num') AS m",
        ") WHERE m = '5'",
      ),
    ],
    [
      "deeply nested SELECT entry_meta AS a, * chains (withStockMetaComparisons)",
      withStockMetaComparisons,
      (size) =>
        `${nested("", "SELECT entry_meta('x') AS a, * FROM (", "SELECT date", ")")(size - 14)} WHERE a = '5'`,
    ],
  ])("%s reads in linear time (%#)", async (_, guard, sized) => {
    const { query, ms, limit } = await atTheCap(sized, guard);
    expect(query.length).toBeGreaterThan(CAP - 64);
    expect(ms).toBeLessThan(limit);
  });

  // Before w31-routine/379, a second stray `)` pushed `undefined` until the
  // array outgrew memory, then threw. That fails here with no clock: the
  // query is 24 characters, so there is no smaller one to time it against.
  it("closes no SELECT past the outermost on a stray `)`, instead of filling memory", () => {
    expect(inventoryGroupByError("SELECT date GROUP BY x))")).toBeUndefined();
  });
});
