import BigNumber from "bignumber.js";
import type { DirectiveJson } from "@rustledger/wasm";
import {
  divideWithPythonDecimalContext,
  writtenScale,
} from "./decimal-context";

const Rate = BigNumber.clone({
  DECIMAL_PLACES: 28,
  ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN,
});

interface PricePoint {
  date: string;
  rate: BigNumber;
  /** Decimal places the price was written with (an inverse: its own places). */
  scale: number;
}

/** A rate with the decimal places Python's `Decimal` would keep for it. */
interface ScaledRate {
  value: BigNumber;
  scale: number;
  /** The quote as written, on the side it was quoted in; a divided rate has none. */
  text?: string;
}

/** One price quote in stream order. */
export interface PriceQuote {
  date: string;
  base: string;
  quote: string;
  value: BigNumber;
  scale: number;
  /** The number as written (`"0.90"`), kept by the side the quote wins. */
  text?: string;
}

/**
 * One settled day for a canonical pair: the `(first, second)` rate beside
 * its reverse. A side is `null` when it would divide by a zero quote — a
 * zero quote itself is kept in its own direction, as upstream keeps it.
 */
interface SettledPriceDay {
  date: string;
  forward: ScaledRate | null;
  reverse: ScaledRate | null;
}

/** One canonical pair's settled days, in ascending date order. */
export interface SettledPair {
  first: string;
  second: string;
  days: SettledPriceDay[];
}

/**
 * Settle every pair's days by the shared reciprocal rule
 * (`bea_engine.ledger.prices.settle_price_days`, w5/556 + w5/740), which the
 * vendored fava-slim `FavaPriceMap` delegates to: quotes arrive in entry
 * order, which decides only same-direction same-day duplicates (the last
 * line wins, as it always has). Everything else is order-free — a day quoted
 * in one direction keeps its quote; a day quoted in both is won by the
 * direction quoted less often up to that day, inverted into alphabetical
 * order; a tie favors the quote from the alphabetically later currency.
 * The winning quote stays exact in its own direction; only the derived
 * direction divides (under Python's 28-digit Decimal context, like every
 * other inverse rate here).
 */
export function settlePriceDays(quotes: PriceQuote[]): SettledPair[] {
  const grouped = new Map<
    string,
    { first: string; second: string; quotes: PriceQuote[] }
  >();
  for (const quote of quotes) {
    const first = quote.base < quote.quote ? quote.base : quote.quote;
    const second = quote.base < quote.quote ? quote.quote : quote.base;
    const entry = grouped.get(`${first} ${second}`);
    if (entry) entry.quotes.push(quote);
    else grouped.set(`${first} ${second}`, { first, second, quotes: [quote] });
  }
  const pairs: SettledPair[] = [];
  for (const { first, second, quotes: pairQuotes } of [
    ...grouped.values(),
  ].sort((a, b) =>
    a.first === b.first
      ? a.second < b.second
        ? -1
        : 1
      : a.first < b.first
        ? -1
        : 1,
  )) {
    const days = settlePair(first, second, pairQuotes);
    if (days.length > 0) pairs.push({ first, second, days });
  }
  return pairs;
}

function settlePair(
  first: string,
  second: string,
  quotes: PriceQuote[],
): SettledPriceDay[] {
  // Quote counts up to a day: one element per quote, so same-day duplicates
  // in one direction each count (bisect_right semantics).
  const forwardDays = quotes
    .filter((q) => q.base === first && q.quote === second)
    .map((q) => q.date)
    .sort();
  const reverseDays = quotes
    .filter((q) => q.base === second && q.quote === first)
    .map((q) => q.date)
    .sort();
  // Last line wins per direction and day, in stream order.
  const lastForward = new Map<string, PriceQuote>();
  const lastReverse = new Map<string, PriceQuote>();
  for (const q of quotes) {
    if (q.base === first && q.quote === second) lastForward.set(q.date, q);
    else if (q.base === second && q.quote === first) lastReverse.set(q.date, q);
  }
  const days = [
    ...new Set([...lastForward.keys(), ...lastReverse.keys()]),
  ].sort();
  return days.flatMap((day): SettledPriceDay[] => {
    const own = lastForward.get(day);
    const other = lastReverse.get(day);
    if (own !== undefined && other !== undefined) {
      return [
        countUpTo(reverseDays, day) <= countUpTo(forwardDays, day)
          ? { date: day, forward: inverseOf(other), reverse: exactOf(other) }
          : { date: day, forward: exactOf(own), reverse: inverseOf(own) },
      ];
    }
    if (own !== undefined) {
      return [{ date: day, forward: exactOf(own), reverse: inverseOf(own) }];
    }
    if (other !== undefined) {
      return [
        { date: day, forward: inverseOf(other), reverse: exactOf(other) },
      ];
    }
    return [];
  });
}

/** Quotes with a date on or before `day` (the lists are date-sorted). */
function countUpTo(sortedDays: string[], day: string): number {
  let low = 0;
  let high = sortedDays.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((sortedDays[middle] as string) <= day) low = middle + 1;
    else high = middle;
  }
  return low;
}

function exactOf(quote: PriceQuote): ScaledRate {
  return { value: quote.value, scale: quote.scale, text: quote.text };
}

function inverseOf(quote: PriceQuote): ScaledRate | null {
  if (quote.value.isZero()) return null;
  const value = divideWithPythonDecimalContext(1, quote.value);
  return { value, scale: value.decimalPlaces() ?? 0 };
}

const SEP = " ";
const key = (base: string, quote: string): string => `${base}${SEP}${quote}`;

/**
 * A read-only price lookup built from `Price` directives — a focused port of
 * fava-slim's `FavaPriceMap` for the value-conversion use case. Settles each
 * pair's days by {@link settlePriceDays} (a day quoted both ways is won by
 * the direction quoted less often, ties favor the later currency) and
 * resolves the latest (or as-of-date) rate for a currency pair.
 * `getRate(base, quote)` returns a stringifiable `BigNumber`, or `null`
 * when no path exists.
 *
 * `getScaledRate` is the same lookup with the price's written decimal places.
 * `Decimal` multiplication sums the operands' places (`10 * Decimal("200.00")`
 * is `Decimal("2000.00")`) and a `BigNumber` rate has already dropped its
 * trailing zeros, so a valued amount's places cannot be recovered from the
 * product (w22/016).
 *
 * `firstDate` is the first day `base` has a rate in `quote`, or `null` when
 * it never has one: a day before it is too early for the pair, not a day the
 * ledger has no path for (w31-routine/480).
 */
export interface PriceMap {
  getRate(base: string, quote: string, date?: string): BigNumber | null;
  getScaledRate(base: string, quote: string, date?: string): ScaledRate | null;
  firstDate(base: string, quote: string): string | null;
}

export function buildPriceMap(directives: DirectiveJson[]): PriceMap {
  const quotes: PriceQuote[] = [];
  directives.forEach((directive) => {
    if (directive.type !== "price") return;
    quotes.push({
      date: directive.date,
      base: directive.currency,
      quote: directive.amount.currency,
      value: new Rate(directive.amount.number),
      scale: writtenScale(directive.amount.number),
    });
  });

  // Settled days per canonical pair; the lookup lists stay date-sorted with
  // one point per day, as before.
  const map = new Map<string, PricePoint[]>();
  for (const { first, second, days } of settlePriceDays(quotes)) {
    const forward: PricePoint[] = [];
    const reverse: PricePoint[] = [];
    for (const day of days) {
      if (day.forward !== null) {
        forward.push({
          date: day.date,
          rate: day.forward.value,
          scale: day.forward.scale,
        });
      }
      if (day.reverse !== null) {
        reverse.push({
          date: day.date,
          rate: day.reverse.value,
          scale: day.reverse.scale,
        });
      }
    }
    if (forward.length > 0) map.set(key(first, second), forward);
    if (reverse.length > 0) map.set(key(second, first), reverse);
  }

  const lookup = (
    base: string,
    quote: string,
    date?: string,
  ): ScaledRate | null => {
    if (base === quote) return { value: new Rate(1), scale: 0 };
    const list = map.get(key(base, quote));
    if (!list || list.length === 0) return null;
    if (date === undefined) {
      const last = list[list.length - 1];
      return { value: last.rate, scale: last.scale };
    }
    // Latest point with date <= the requested date. Price histories can have
    // one entry per day for years; bisect instead of walking from the start on
    // every valuation.
    let low = 0;
    let high = list.length - 1;
    let foundIndex = -1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (list[middle].date <= date) {
        foundIndex = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (foundIndex === -1) return null;
    const found = list[foundIndex];
    return { value: found.rate, scale: found.scale };
  };

  return {
    getRate: (base, quote, date) => lookup(base, quote, date)?.value ?? null,
    getScaledRate: lookup,
    firstDate: (base, quote) =>
      base === quote ? null : (map.get(key(base, quote))?.[0]?.date ?? null),
  };
}

/**
 * Convert a units inventory (`currency -> BigNumber`) into `targetCurrency`
 * using market rates from `priceMap`. Amounts already in the target pass
 * through; amounts with no conversion path stay in their original currency
 * (matching fava's "leave unconvertible positions as-is" behavior).
 */
export function convertInventory(
  balance: Map<string, BigNumber>,
  targetCurrency: string,
  priceMap: PriceMap,
  date?: string,
): Map<string, BigNumber> {
  const result = new Map<string, BigNumber>();
  const addInto = (currency: string, value: BigNumber): void => {
    const existing = result.get(currency);
    result.set(currency, existing ? existing.plus(value) : value);
  };

  balance.forEach((number, currency) => {
    if (currency === targetCurrency) {
      addInto(targetCurrency, number);
      return;
    }
    const rate = priceMap.getRate(currency, targetCurrency, date);
    if (rate) addInto(targetCurrency, number.times(rate));
    else addInto(currency, number);
  });

  return result;
}
