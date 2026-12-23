import type { DirectiveJson, FileMap, QueryResult } from "@rustledger/wasm";
import BigNumber from "bignumber.js";
import { blankCommentsAndStrings } from "./bql-guard-scans";
import { addDays } from "./interval-series";
import { buildPriceMap } from "./price-map";

/**
 * BQL's market values where a trade is newer than the ledger's last quote
 * (w6/m14).
 *
 * Stock values a lot by the `price` directives alone. The engine also reads a
 * price from each posting's cost and `@`, so ten shares quoted at 200 USD and
 * bought later at 150 were worth 1500 USD, not 2000. A `price` directive wins
 * over a trade of its own day, so the query runs over the source with the
 * quote in force written out again on the day of each trade
 * ({@link withQuotesRestated}), at the end of the entry point, where no line
 * moves. A trade before the first quote still prices a value dated before it.
 *
 * Only a line in the trade's own direction displaces its price, so a quote
 * written the other way (`USD 0.9 EUR` beside `EUR @ 1.2 USD`) is restated
 * divided on the trade's day, and as written the day after: from then on the
 * engine reads 0.9, not the reciprocal of a rounded reciprocal. On the day
 * itself a quote above one can still differ past its 20th digit or so.
 *
 * Nothing says "no price": a lot whose commodity no directive quotes in its
 * cost currency, which stock leaves in units, still takes its trade's price.
 * `value()` answers it so, a documented difference (w1/229); `AT value`, which
 * 0.24 refused, is refused when its answer holds such a lot
 * ({@link unquotedValueError}). A position without a cost is in units in both.
 *
 * A query that lists the directives themselves ({@link listsPrices}) cannot
 * run over restated ones, which would show as rows. It runs over the source
 * as written, and is refused when a trade's price reached its answer
 * ({@link tradedLookupError}, w6/051).
 */

/** What reads the engine's prices: a valuing function's call, or `AT value`. */
const READS_PRICES =
  /(?<![\w$])(?:value|convert|getprice)[ \t\r\n]*\(|(?<![\w$])at[ \t\r\n]+value(?![\w$])/iu;
/** A table that lists the `price` directives. */
const LISTS_PRICES =
  /(?<![\w$])(?:from|join)[ \t\r\n("#]*(?:prices|entries)(?![\w$])/iu;
const IS_PRINT = /^[ \t\r\n]*print(?![\w$])/iu;
/** `AT value` in a `BALANCES` or `JOURNAL` statement. */
const AT_VALUE = /(?<![\w$])at([ \t\r\n]+)value(?![\w$])/iu;
const AT_STATEMENT = /^[ \t\r\n]*(balances|journal)(?![\w$])/iu;

/** The query with comments and strings blanked, a quoted table name kept. */
const readable = (query: string) =>
  blankCommentsAndStrings(query.replace(/"([a-z]+)"/giu, " $1 "));

/** Whether `query` values anything at the engine's prices. */
export function readsPrices(query: string): boolean {
  if (!/value|convert|getprice/iu.test(query)) return false;
  return READS_PRICES.test(readable(query));
}

/** Whether `query` lists the `price` directives, where a restated one would show. */
export function listsPrices(query: string): boolean {
  const text = readable(query);
  return LISTS_PRICES.test(text) || IS_PRINT.test(text);
}

/** A trade whose day has no `price` directive in its direction. */
interface DisplacedQuote {
  date: string;
  account: string;
  base: string;
  /** The quote in force that day, which the engine passes over. */
  number: string;
  currency: string;
}

export interface TradedPrices {
  /** The `price` lines that restate the quote in force on a trade's day. */
  restated: readonly string[];
  /** The quotes the engine passes over for a trade, once per day and pair. */
  displaced: readonly DisplacedQuote[];
  /**
   * Each commodity held at a cost no `price` directive quotes it in, with
   * those cost currencies.
   */
  unquoted: ReadonlyMap<string, ReadonlySet<string>>;
}

/** The engine keeps this many decimal places. */
const EngineRate = BigNumber.clone({
  DECIMAL_PLACES: 28,
  ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN,
});
/** The largest number the engine holds with all of them, rounded down. */
const FULL_SCALE_LIMIT = 7.9;

/** `1 / quote` to every place the engine holds, so it divides back to `quote`. */
function reciprocal(quote: BigNumber): string {
  const rate = new EngineRate(1).div(quote);
  return (rate.lt(FULL_SCALE_LIMIT) ? rate : rate.precision(28)).toFixed();
}

const pairKey = (date: string, a: string, b: string) =>
  `${date} ${a < b ? `${a} ${b}` : `${b} ${a}`}`;

export function tradedPrices(
  directives: readonly DirectiveJson[],
): TradedPrices {
  const quotes = buildPriceMap([...directives]);
  const quotedDays = new Set<string>();
  /** The same, in the direction written: `<date> <base> <quote>`. */
  const written = new Set<string>();
  for (const directive of directives) {
    if (directive.type !== "price") continue;
    const { date, currency, amount } = directive;
    quotedDays.add(pairKey(date, currency, amount.currency));
    written.add(`${date} ${currency} ${amount.currency}`);
  }
  const restated = new Set<string>();
  const displaced = new Map<string, DisplacedQuote>();
  /** Each written quote to restore, by the day and pair it is restored on. */
  const restored = new Map<string, string>();
  const dividedDays = new Set<string>();
  const unquoted = new Map<string, Set<string>>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const { account, units, cost, price } of directive.postings) {
      if (!units?.currency) continue;
      const base = units.currency;
      if (cost?.currency && quotes.firstDate(base, cost.currency) === null) {
        const currencies = unquoted.get(base) ?? new Set<string>();
        unquoted.set(base, currencies.add(cost.currency));
      }
      for (const currency of [cost?.currency, price?.currency]) {
        if (!currency || currency === base) continue;
        const rate = quotes.getScaledRate(base, currency, directive.date);
        if (rate === null) continue;
        const { inverseOf: quote } = rate;
        const number = quote
          ? reciprocal(quote.value)
          : rate.value.toFixed(rate.scale);
        const { date } = directive;
        restated.add(`${date} price ${base} ${number} ${currency}`);
        const day = `${date} ${base} ${currency}`;
        if (!written.has(day)) {
          displaced.set(day, { date, account, base, number, currency });
        }
        if (!quote) continue;
        dividedDays.add(pairKey(directive.date, base, currency));
        const next = addDays(directive.date, 1);
        if (next.length > directive.date.length) continue; // past year 9999
        restored.set(
          pairKey(next, base, currency),
          `${next} price ${currency} ${quote.value.toFixed(quote.scale)} ${base}`,
        );
      }
    }
  }
  for (const [day, line] of restored) {
    // The day's own quote stands, and a divided one is restored a day later.
    if (!quotedDays.has(day) && !dividedDays.has(day)) restated.add(line);
  }
  return {
    restated: [...restated],
    displaced: [...displaced.values()],
    unquoted,
  };
}

/** `files` with `lines` written after the entry point's last line. */
export function withLinesAppended(
  files: FileMap,
  entryPoint: string,
  lines: readonly string[],
): FileMap {
  if (lines.length === 0) return files;
  return {
    ...files,
    [entryPoint]: `${files[entryPoint] ?? ""}\n${lines.join("\n")}\n`,
  };
}

const PROBE = "beancount.io quote probe";
/** No `.bean`, so that an `include "*.bean"` loads it no earlier. */
const PROBE_FILE = "beancount-io-quote-probe";

/**
 * `files` twice, apart in the prices the engine reads and in no row a table
 * lists: each with a transaction of no units on the day of every displaced
 * quote, without a price (`traded`: the trade's stands) or at the quote
 * (`quoted`). The engine reads a day's last transaction in load order, so they
 * are in a file included last. A query that answers the two alike read no
 * trade's price where a quote was in force.
 */
export function withQuoteProbes(
  files: FileMap,
  entryPoint: string,
  displaced: readonly DisplacedQuote[],
): { traded: FileMap; quoted: FileMap } {
  const folder = entryPoint.slice(0, entryPoint.lastIndexOf("/") + 1);
  const source = withLinesAppended(files, entryPoint, [
    `include "${PROBE_FILE}"`,
  ]);
  const probed = (priced: boolean): FileMap => ({
    ...source,
    [`${folder}${PROBE_FILE}`]: displaced
      .map(
        ({ date, account, base, number, currency }, index) =>
          `${date} * "${PROBE} ${index}"\n  ${account}  0 ${base}${priced ? ` @ ${number} ${currency}` : ""}\n`,
      )
      .join(""),
  });
  return { traded: probed(false), quoted: probed(true) };
}

/**
 * An answer to compare: without the probes `PRINT` lists, and each number to
 * 20 digits, past which a divided quote is rounding, without its zeros.
 */
function comparable({ rows }: QueryResult): string {
  return JSON.stringify(
    rows.filter(
      ([cell]) => !(typeof cell === "string" && cell.includes(PROBE)),
    ),
    (_, value: unknown) =>
      typeof value === "string" && /^-?\d+(?:\.\d+)?$/u.test(value)
        ? new BigNumber(value).precision(20).toFixed()
        : value,
  );
}

/**
 * The refusal of a price lookup in a query that lists the `price` directives,
 * when its answers over the two {@link withQuoteProbes} differ, or `undefined`.
 */
export function tradedLookupError(
  traded: QueryResult,
  quoted: QueryResult,
): QueryResult | undefined {
  if (comparable(traded) === comparable(quoted)) return undefined;
  return refusal(
    "getprice(), convert() and value() over #prices or #entries, or in PRINT FROM, would read what a commodity was traded for here, not the last price directive before it. Look the price up over postings, as in SELECT DISTINCT getprice('HOOL', 'USD') FROM #postings.",
    "Look the price up over postings: SELECT DISTINCT getprice('HOOL', 'USD') FROM #postings.",
  );
}

function refusal(message: string, hint: string): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint,
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}

/**
 * A `BALANCES` or `JOURNAL` statement that says `AT value`, without it: its
 * answer holds the positions it values, each with its cost. `undefined` for
 * any other statement.
 */
export function atLotsOf(query: string): string | undefined {
  const text = blankCommentsAndStrings(query, true);
  if (!AT_STATEMENT.test(text)) return undefined;
  const at = AT_VALUE.exec(text);
  if (at === null) return undefined;
  return `${query.slice(0, at.index)}${query.slice(at.index + at[0].length)}`;
}

/** The currency of `amount`, an engine amount's JSON, or `undefined`. */
function currencyOf(amount: unknown): string | undefined {
  if (typeof amount !== "object" || amount === null) return undefined;
  const { currency } = amount as { currency?: unknown };
  return typeof currency === "string" ? currency : undefined;
}

/**
 * The refusal of an `AT value` whose answer holds a lot of a commodity at a
 * cost currency `unquoted` lists for it, or `undefined`. `lots` is the same
 * statement's answer without `AT value` ({@link atLotsOf}): a position
 * without a cost, or at a quoted one, is valued as stock values it.
 */
export function unquotedValueError(
  query: string,
  lots: QueryResult,
  unquoted: ReadonlyMap<string, ReadonlySet<string>>,
): QueryResult | undefined {
  const held = new Set<string>();
  const walk = (cell: unknown): void => {
    if (Array.isArray(cell)) cell.forEach(walk);
    else if (typeof cell === "object" && cell !== null) {
      const { units, cost } = cell as { units?: unknown; cost?: unknown };
      const base = currencyOf(units);
      const costCurrency = currencyOf(cost);
      if (base && costCurrency && unquoted.get(base)?.has(costCurrency)) {
        held.add(base);
      }
      Object.values(cell).forEach(walk);
    }
  };
  walk(lots.rows);
  if (held.size === 0) return undefined;
  const names = [...held].sort().join(", ");
  const statement = AT_STATEMENT.exec(blankCommentsAndStrings(query))![1]!;
  return refusal(
    `${statement.toUpperCase()} … AT value needs a price for ${names}: no price directive quotes it in its cost currency, and this query engine would value it at what it was traded for. Add a price directive, or use AT units or AT cost.`,
    `Add a price directive for ${names}, or use AT units or AT cost.`,
  );
}
