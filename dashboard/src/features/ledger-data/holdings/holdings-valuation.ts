/**
 * Holdings valued from the ledger's `price` directives only (w5/1231).
 *
 * The engine's BQL `getprice` and `value` read a price database that also
 * holds the prices it implies from every `{cost}` and `@` posting, so a later
 * purchase read as a market quote: 10 VTI bought at 180 EUR showed a price of
 * 190.00 and a 5.56% gain from a second buy at 190 EUR, when the ledger quotes
 * VTI in USD only. The hosted holdings read (`getLedgerHoldings`, REST, MCP)
 * and `bea report holdings` value from the directives alone: the latest on or
 * before today, in either direction of the pair, and a lot with no quote at
 * cost, its pair reported as missing. The Holdings statements here select
 * units and cost only, and these functions add the price, market value and
 * gain by the same rule.
 *
 * Arithmetic is exact on decimal strings, rounded as Python's `Decimal` and
 * the ledger's query results are: 28 significant digits, half-even.
 */
import {
  absDecimalNumber,
  decimalUnits,
  formatUnits,
  negateDecimalNumber,
  parseDecimalNumber,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import {
  DERIVED_FRACTION_DIGITS,
  formatDerivedDecimal,
} from "@/common/lib/format/format-derived-decimal";
import { fractionDigitsOf } from "@/common/lib/format/format-number";

/** A decimal as signed units of `10^-scale`. */
type Decimal = { units: bigint; scale: number };

/** A `{ currency: number }` cell, its numbers plain decimals. */
type Money = Record<string, string>;

/** Significant digits in Python's default `Decimal` context. */
const PRECISION = 28;

const ONE: Decimal = { units: 1n, scale: 0 };
const HUNDRED: Decimal = { units: 100n, scale: 0 };

/** A ledger decimal (a string, or a finite JSON number), or `null`. */
function decimalOf(cell: unknown): Decimal | null {
  const plain =
    typeof cell === "string" || (typeof cell === "number" && isFinite(cell))
      ? parseDecimalNumber(String(cell))
      : null;
  if (plain === null) return null;
  const scale = plain.split(".")[1]?.length ?? 0;
  return { units: decimalUnits(plain, scale), scale };
}

const textOf = ({ units, scale }: Decimal) => formatUnits(units, scale);

/** Trailing fraction zeros dropped: `20.00` → `20`, `0.050` → `0.05`. */
function normalized({ units, scale }: Decimal): Decimal {
  while (scale > 0 && units % 10n === 0n) {
    units /= 10n;
    scale -= 1;
  }
  return { units, scale };
}

/**
 * `value` in Python's context: rounded half-even to 28 significant digits,
 * unchanged when it fits. `sticky` says digits below it were already cut and
 * were not zero.
 */
function inContext({ units, scale }: Decimal, sticky = false): Decimal {
  const negative = units < 0n;
  const magnitude = negative ? -units : units;
  const excess = magnitude.toString().length - PRECISION;
  if (excess <= 0) return { units, scale };
  const divisor = 10n ** BigInt(excess);
  let kept = magnitude / divisor;
  const twice = (magnitude % divisor) * 2n;
  if (twice > divisor || (twice === divisor && (sticky || kept % 2n === 1n))) {
    kept += 1n;
  }
  let keptScale = scale - excess;
  if (keptScale < 0) {
    kept *= 10n ** BigInt(-keptScale);
    keptScale = 0;
  }
  return { units: negative ? -kept : kept, scale: keptScale };
}

function times(left: Decimal, right: Decimal): Decimal {
  return inContext({
    units: left.units * right.units,
    scale: left.scale + right.scale,
  });
}

/** `numerator / denominator` as Python's `Decimal` divides, trailing zeros dropped. */
function quotient(numerator: Decimal, denominator: Decimal): Decimal {
  const negative = numerator.units < 0n !== denominator.units < 0n;
  const top =
    (numerator.units < 0n ? -numerator.units : numerator.units) *
    10n ** BigInt(denominator.scale);
  const bottom =
    (denominator.units < 0n ? -denominator.units : denominator.units) *
    10n ** BigInt(numerator.scale);
  // Enough places for 28 significant digits and a rounding digit.
  const places = Math.max(
    0,
    PRECISION + 2 + bottom.toString().length - top.toString().length,
  );
  const scaled = top * 10n ** BigInt(places);
  const whole = scaled / bottom;
  return normalized(
    inContext(
      { units: negative ? -whole : whole, scale: places },
      scaled % bottom !== 0n,
    ),
  );
}

/** One pair's quotes on one day: the last of each direction, and how many. */
type PriceDay = {
  forward?: Decimal;
  reverse?: Decimal;
  forwardCount: number;
  reverseCount: number;
};

/** A pair's latest quote, or the quote of the other direction it inverts. */
type Quote = { rate: Decimal; inverts: boolean };

type QuoteLookup = (base: string, quote: string) => Decimal | null;

const pairKey = (base: string, quote: string) => `${base}\u0000${quote}`;

/** Each price read's lookup: the four groupings share one read. */
const lookups = new WeakMap<readonly unknown[][], QuoteLookup>();

/**
 * The latest quote on or before today for each pair, from the rows of
 * `holdingsPricesStatement` (`date, currency, rate, quote`, oldest first,
 * already cut at today), by the holdings read's rule. A day quoted in one
 * direction keeps its quote. A day quoted in both is won by the direction
 * quoted less often up to that day, and a tie by the quote from the
 * alphabetically later currency, so line order never decides it; within one
 * direction and day the last line wins. The winning quote stays exact in its
 * own direction and the other divides, once it is asked for. A zero quote
 * counts; it has no inverse, so the other direction keeps its previous quote.
 * A currency is worth 1 of itself.
 */
function directivePrices(rows: readonly unknown[][]): QuoteLookup {
  const cached = lookups.get(rows);
  if (cached) return cached;
  const pairs = new Map<string, Map<string, PriceDay>>();
  for (const [date, base, rateCell, quote] of rows) {
    if (
      typeof date !== "string" ||
      typeof base !== "string" ||
      typeof quote !== "string" ||
      base === "" ||
      quote === "" ||
      base === quote
    ) {
      continue;
    }
    const rate = decimalOf(rateCell);
    if (rate === null) continue;
    const forward = base < quote;
    const key = forward ? pairKey(base, quote) : pairKey(quote, base);
    const days = pairs.get(key) ?? new Map<string, PriceDay>();
    pairs.set(key, days);
    const day = days.get(date) ?? { forwardCount: 0, reverseCount: 0 };
    days.set(date, day);
    if (forward) {
      day.forward = rate;
      day.forwardCount += 1;
    } else {
      day.reverse = rate;
      day.reverseCount += 1;
    }
  }
  const latest = new Map<string, Quote>();
  for (const [key, days] of pairs) {
    const [first, second] = key.split("\u0000") as [string, string];
    let forwardSeen = 0;
    let reverseSeen = 0;
    for (const date of [...days.keys()].sort()) {
      const day = days.get(date)!;
      forwardSeen += day.forwardCount;
      reverseSeen += day.reverseCount;
      const reverseWins =
        day.reverse !== undefined &&
        (day.forward === undefined || reverseSeen <= forwardSeen);
      const [base, quote, rate] = reverseWins
        ? [second, first, day.reverse!]
        : [first, second, day.forward!];
      latest.set(pairKey(base, quote), { rate, inverts: false });
      if (rate.units !== 0n) {
        latest.set(pairKey(quote, base), { rate, inverts: true });
      }
    }
  }
  const lookup: QuoteLookup = (base, quote) => {
    if (base === quote) return ONE;
    const found = latest.get(pairKey(base, quote));
    if (found?.inverts) {
      found.rate = quotient(ONE, found.rate);
      found.inverts = false;
    }
    return found?.rate ?? null;
  };
  lookups.set(rows, lookup);
  return lookup;
}

/** A money cell, or an empty one; a number that is not a decimal is left out. */
function moneyOf(cell: unknown): Money {
  if (typeof cell !== "object" || cell === null || Array.isArray(cell)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(cell).flatMap(([currency, number]) => {
      const plain = parseDecimalNumber(String(number));
      return plain === null ? [] : [[currency, plain]];
    }),
  );
}

/** The sum of a money cell's numbers, whatever their currencies, as BQL's `sum(number(…))`. */
const numberOf = (money: Money) => sumDecimalNumbers(Object.values(money));

const isZero = (number: string) => /^-?[0.]*$/.test(number);

/** Money cells added per currency; a currency that sums to zero drops out, as the ledger's cells drop it. */
function addMoney(cells: readonly Money[]): Money {
  const byCurrency = new Map<string, string[]>();
  for (const cell of cells) {
    for (const [currency, number] of Object.entries(cell)) {
      const numbers = byCurrency.get(currency) ?? [];
      numbers.push(number);
      byCurrency.set(currency, numbers);
    }
  }
  const sum: Money = {};
  for (const [currency, numbers] of byCurrency) {
    const total = sumDecimalNumbers(numbers);
    if (!isZero(total)) sum[currency] = total;
  }
  return sum;
}

/**
 * Gain over the book value, in percent: market value minus book value, over
 * the book value's magnitude, signed (w4/1019). A nonzero market value over a
 * zero basis has no percentage.
 */
function gainPercent(market: Money, book: Money): string | null {
  const basis = numberOf(book);
  const marketValue = numberOf(market);
  if (isZero(basis)) return isZero(marketValue) ? "0" : null;
  const gain = sumDecimalNumbers([marketValue, negateDecimalNumber(basis)]);
  return textOf(
    normalized(
      times(
        quotient(decimalOf(gain)!, decimalOf(absDecimalNumber(basis))!),
        HUNDRED,
      ),
    ),
  );
}

/** An empty cost inventory can still describe a known zero in the lot's cost currency. */
function displayedBookValue(
  book: unknown,
  units: Money,
  costCurrency: string,
): unknown {
  if (
    costCurrency &&
    book !== null &&
    typeof book === "object" &&
    !Array.isArray(book) &&
    Object.keys(book).length === 0 &&
    Object.values(units).some((amount) => !isZero(amount))
  ) {
    return { [costCurrency]: "0" };
  }
  return book;
}

/** What one row is worth: its cells, its quote, book value and market value. */
type ValuedRow = {
  cells: unknown[];
  price: string;
  book: Money;
  market: Money;
};

/** A Holdings statement's result: its column names and rows. */
export interface HoldingsTable {
  headers: string[];
  rows: unknown[][];
}

/** The table with price, market value and gain, and the pairs with no price. */
export interface ValuedHoldings extends HoldingsTable {
  /** `<commodity>→<cost currency>` for each held lot with no quote, sorted. */
  missingPrices: string[];
  /** Widest recorded scale per currency in the inputs to the statement. */
  recordedPlaces?: ReadonlyMap<string, number>;
}

export type HoldingsValuation = (
  table: HoldingsTable,
  prices: readonly unknown[][],
) => ValuedHoldings;

/** The statements' helper columns, read here and not shown. */
const HELPER_COLUMNS = new Set([
  "currency",
  "cost_currency",
  "unit_places",
  "cost_places",
]);

const textCell = (cell: unknown) => (typeof cell === "string" ? cell : "");

/**
 * A valuation for one Holdings statement. Each row's lot is valued at its
 * quote in its cost currency; a row with no cost currency (cash, units held
 * without a cost) is worth its units, as BQL's `value` leaves them; a held
 * lot with no quote is worth its book value. `price` adds the quote column
 * before the book value; `byCostCurrency` adds the rows of one cost currency
 * together after valuing each commodity in them.
 */
function holdingsValuation(options: {
  price: boolean;
  byCostCurrency?: boolean;
}): HoldingsValuation {
  /** The items with the price before the book value's and the values after it. */
  const withValues = <T>(
    items: readonly T[],
    bookAt: number,
    price: T,
    market: T,
    gain: T,
  ): T[] =>
    items.flatMap((item, index) =>
      index !== bookAt
        ? [item]
        : [...(options.price ? [price] : []), item, market, gain],
    );

  return ({ headers, rows }, prices) => {
    const at = (name: string) => headers.indexOf(name);
    const [
      unitsAt,
      bookAt,
      currencyAt,
      heldAt,
      unitPlacesAt,
      costPlacesAt,
      costAt,
    ] = [
      at("units"),
      at("book_value"),
      at("currency"),
      at("cost_currency"),
      at("unit_places"),
      at("cost_places"),
      at("cost"),
    ];
    const quoteOf = directivePrices(prices);
    const missing = new Set<string>();
    const recordedPlaces = new Map<string, number>();
    const recordPlaces = (currency: string, places: number) => {
      if (currency !== "" && Number.isInteger(places) && places > 0) {
        recordedPlaces.set(
          currency,
          Math.max(recordedPlaces.get(currency) ?? 0, places),
        );
      }
    };
    for (const [, , rate, quote] of prices) {
      const places = fractionDigitsOf(textCell(rate));
      if (places <= DERIVED_FRACTION_DIGITS)
        recordPlaces(textCell(quote), places);
    }
    const lots = rows.map((row) => {
      const units = moneyOf(row[unitsAt]);
      const book = moneyOf(row[bookAt]);
      const commodity = textCell(row[currencyAt]);
      const heldIn = textCell(row[heldAt]);
      recordPlaces(commodity, Number(row[unitPlacesAt]));
      recordPlaces(heldIn, Number(row[costPlacesAt]));
      const cells = row.flatMap((cell, index) => {
        if (HELPER_COLUMNS.has(headers[index]!)) return [];
        if (index === bookAt) return [displayedBookValue(cell, units, heldIn)];
        return [
          index === costAt && typeof cell === "string"
            ? formatDerivedDecimal(cell, heldIn)
            : cell,
        ];
      });
      const lot = { cells, units, heldIn, book, price: "" };
      if (heldIn === "" || commodity === "") return { ...lot, market: units };
      const held = decimalOf(units[commodity]);
      if (held === null) return { ...lot, market: book };
      const rate = quoteOf(commodity, heldIn);
      if (rate === null) {
        missing.add(`${commodity}→${heldIn}`);
        return { ...lot, market: book };
      }
      const market = times(held, rate);
      return {
        ...lot,
        price: formatDerivedDecimal(textOf(rate), heldIn),
        market: market.units === 0n ? {} : { [heldIn]: textOf(market) },
      };
    });
    let kept = headers.filter((header) => !HELPER_COLUMNS.has(header));
    let valued: ValuedRow[] = lots;
    if (options.byCostCurrency) {
      const groups = new Map<string, typeof lots>();
      for (const lot of lots) {
        const group = groups.get(lot.heldIn) ?? [];
        group.push(lot);
        groups.set(lot.heldIn, group);
      }
      kept = ["units", "book_value"];
      valued = [...groups.entries()].map(([heldIn, group]) => {
        const units = addMoney(group.map((lot) => lot.units));
        const book = addMoney(group.map((lot) => lot.book));
        const market = addMoney(group.map((lot) => lot.market));
        return {
          cells: [units, displayedBookValue(book, units, heldIn)],
          price: "",
          book,
          market,
        };
      });
    }
    const bookColumn = kept.indexOf("book_value");
    return {
      headers: withValues(
        kept,
        bookColumn,
        "price",
        "market_value",
        "unrealized_profit_pct",
      ),
      rows: valued.map(({ cells, price, book, market }) =>
        withValues<unknown>(
          cells,
          bookColumn,
          price,
          market,
          gainPercent(market, book),
        ),
      ),
      missingPrices: [...missing].sort(),
      recordedPlaces,
    };
  };
}

/** Holdings, one row per lot, and Holdings by Currency: a quote column before the book value. */
export const valueHoldings = holdingsValuation({ price: true });
export const valueHoldingsByCurrency = valueHoldings;

/** Holdings by Account. */
export const valueHoldingsByAccount = holdingsValuation({ price: false });

/** Holdings by Cost Currency. */
export const valueHoldingsByCostCurrency = holdingsValuation({
  price: false,
  byCostCurrency: true,
});
