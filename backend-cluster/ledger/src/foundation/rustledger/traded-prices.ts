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
 */

/** What reads the engine's prices: a valuing function's call, or `AT value`. */
const READS_PRICES =
  /(?<![\w$])(?:value|convert|getprice)[ \t\r\n]*\(|(?<![\w$])at[ \t\r\n]+value(?![\w$])/iu;
/** A table that lists the `price` directives, where a restated one would show. */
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
  const text = readable(query);
  return (
    READS_PRICES.test(text) && !LISTS_PRICES.test(text) && !IS_PRINT.test(text)
  );
}

export interface TradedPrices {
  /** The `price` lines that restate the quote in force on a trade's day. */
  restated: readonly string[];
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
  for (const directive of directives) {
    if (directive.type !== "price") continue;
    const { date, currency, amount } = directive;
    quotedDays.add(pairKey(date, currency, amount.currency));
  }
  const restated = new Set<string>();
  /** Each written quote to restore, by the day and pair it is restored on. */
  const restored = new Map<string, string>();
  const dividedDays = new Set<string>();
  const unquoted = new Map<string, Set<string>>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const { units, cost, price } of directive.postings) {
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
        const { inverseOf: written } = rate;
        const number = written
          ? reciprocal(written.value)
          : rate.value.toFixed(rate.scale);
        restated.add(`${directive.date} price ${base} ${number} ${currency}`);
        if (!written) continue;
        dividedDays.add(pairKey(directive.date, base, currency));
        const next = addDays(directive.date, 1);
        if (next.length > directive.date.length) continue; // past year 9999
        restored.set(
          pairKey(next, base, currency),
          `${next} price ${currency} ${written.value.toFixed(written.scale)} ${base}`,
        );
      }
    }
  }
  for (const [day, line] of restored) {
    // The day's own quote stands, and a divided one is restored a day later.
    if (!quotedDays.has(day) && !dividedDays.has(day)) restated.add(line);
  }
  return { restated: [...restated], unquoted };
}

/** `files` with `restated` written after the entry point's last line. */
export function withQuotesRestated(
  files: FileMap,
  entryPoint: string,
  restated: readonly string[],
): FileMap {
  if (restated.length === 0) return files;
  return {
    ...files,
    [entryPoint]: `${files[entryPoint] ?? ""}\n${restated.join("\n")}\n`,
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
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `${statement.toUpperCase()} … AT value needs a price for ${names}: no price directive quotes it in its cost currency, and this query engine would value it at what it was traded for. Add a price directive, or use AT units or AT cost.`,
        code: null,
        phase: "query",
        hint: `Add a price directive for ${names}, or use AT units or AT cost.`,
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
