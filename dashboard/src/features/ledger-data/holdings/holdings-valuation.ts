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
import { sumDecimalNumbers } from "@/common/lib/beancount/decimal-number";

/** A decimal as signed units of `10^-scale`. */
type Decimal = { units: bigint; scale: number };

/** Significant digits in Python's default `Decimal` context. */
const PRECISION = 28;

const ONE: Decimal = { units: 1n, scale: 0 };
const HUNDRED: Decimal = { units: 100n, scale: 0 };

const DECIMAL_TEXT = /^([+-]?)(\d+)(?:\.(\d*))?$/;

/** A plain decimal string (or a finite JSON number), or `null`. */
function decimalOf(cell: unknown): Decimal | null {
  const text =
    typeof cell === "number" && Number.isFinite(cell)
      ? String(cell)
      : typeof cell === "string"
        ? cell.trim()
        : "";
  const match = DECIMAL_TEXT.exec(text);
  if (!match) return null;
  const [, sign, whole, fraction = ""] = match;
  const units = BigInt(whole + fraction);
  return { units: sign === "-" ? -units : units, scale: fraction.length };
}

/** Plain decimal text, never `-0`. */
function textOf({ units, scale }: Decimal): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units)
    .toString()
    .padStart(scale + 1, "0");
  const body =
    scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return negative ? `-${body}` : body;
}

/** Trailing fraction zeros dropped: `20.00` → `20`, `0.050` → `0.05`. */
function normalized({ units, scale }: Decimal): Decimal {
  while (scale > 0 && units % 10n === 0n) {
    units /= 10n;
    scale -= 1;
  }
  return { units, scale };
}

/**
 * `magnitude × 10^-scale`, rounded half-even to 28 significant digits;
 * `sticky` says digits below `magnitude` were already cut and were not zero.
 */
function rounded(
  magnitude: bigint,
  scale: number,
  negative: boolean,
  sticky = false,
): Decimal {
  const excess = magnitude.toString().length - PRECISION;
  if (magnitude === 0n || (excess <= 0 && !sticky)) {
    return { units: negative ? -magnitude : magnitude, scale };
  }
  const cut = Math.max(excess, 0);
  const divisor = 10n ** BigInt(cut);
  let kept = magnitude / divisor;
  const twice = (magnitude % divisor) * 2n;
  if (
    cut > 0 &&
    (twice > divisor || (twice === divisor && (sticky || kept % 2n === 1n)))
  ) {
    kept += 1n;
  }
  let resultScale = scale - cut;
  if (resultScale < 0) {
    kept *= 10n ** BigInt(-resultScale);
    resultScale = 0;
  }
  return { units: negative ? -kept : kept, scale: resultScale };
}

/** An exact result in Python's context: one that fits is unchanged. */
function inContext(value: Decimal): Decimal {
  return rounded(
    value.units < 0n ? -value.units : value.units,
    value.scale,
    value.units < 0n,
  );
}

function times(left: Decimal, right: Decimal): Decimal {
  return inContext({
    units: left.units * right.units,
    scale: left.scale + right.scale,
  });
}

function aligned(left: Decimal, right: Decimal): [bigint, bigint, number] {
  const scale = Math.max(left.scale, right.scale);
  return [
    left.units * 10n ** BigInt(scale - left.scale),
    right.units * 10n ** BigInt(scale - right.scale),
    scale,
  ];
}

function plus(left: Decimal, right: Decimal): Decimal {
  const [a, b, scale] = aligned(left, right);
  return inContext({ units: a + b, scale });
}

function negate(value: Decimal): Decimal {
  return { units: -value.units, scale: value.scale };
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
  const sticky = scaled % bottom !== 0n;
  if (whole === 0n) return { units: 0n, scale: 0 };
  return normalized(rounded(whole, places, negative, sticky));
}

/** One pair's quotes on one day: the last of each direction, and how many. */
type PriceDay = {
  forward?: Decimal;
  reverse?: Decimal;
  forwardCount: number;
  reverseCount: number;
};

const pairKey = (base: string, quote: string) => `${base}\u0000${quote}`;

/**
 * The latest quote on or before today for each pair, from the rows of
 * `holdingsPricesStatement` (`date, currency, rate, quote`, oldest first,
 * already cut at today), by the holdings read's rule. A day quoted in one direction keeps its quote. A day
 * quoted in both is won by the direction quoted less often up to that day,
 * and a tie by the quote from the alphabetically later currency, so line
 * order never decides it; within one direction and day the last line wins.
 * The winning quote stays exact in its own direction and the other divides.
 * A zero quote counts; it has no inverse, so the other direction keeps its
 * previous quote. A currency is worth 1 of itself.
 */
function directivePrices(rows: readonly unknown[][]) {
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
  const latest = new Map<string, Decimal>();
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
      latest.set(pairKey(base, quote), rate);
      if (rate.units !== 0n) {
        latest.set(pairKey(quote, base), quotient(ONE, rate));
      }
    }
  }
  return (base: string, quote: string): Decimal | null =>
    base === quote ? ONE : (latest.get(pairKey(base, quote)) ?? null);
}

/** A `{ currency: number }` cell, or an empty one. */
function moneyOf(cell: unknown): Record<string, string> {
  return typeof cell === "object" && cell !== null && !Array.isArray(cell)
    ? Object.fromEntries(
        Object.entries(cell).map(([currency, number]) => [
          currency,
          String(number),
        ]),
      )
    : {};
}

/** The sum of a money cell's numbers, whatever their currencies, as BQL's `sum(number(…))`. */
function numberOf(money: Record<string, string>): Decimal {
  return Object.values(money).reduce<Decimal>(
    (total, number) => {
      const value = decimalOf(number);
      return value === null ? total : plus(total, value);
    },
    { units: 0n, scale: 0 },
  );
}

/** Money cells added per currency; a currency that sums to zero drops out, as the ledger's cells drop it. */
function addMoney(...cells: Record<string, string>[]): Record<string, string> {
  const byCurrency = new Map<string, string[]>();
  for (const cell of cells) {
    for (const [currency, number] of Object.entries(cell)) {
      if (decimalOf(number) === null) continue;
      byCurrency.set(currency, [...(byCurrency.get(currency) ?? []), number]);
    }
  }
  const sum: Record<string, string> = {};
  for (const [currency, numbers] of byCurrency) {
    const total = sumDecimalNumbers(numbers);
    if (decimalOf(total)?.units !== 0n) sum[currency] = total;
  }
  return sum;
}

/**
 * Gain over the book value, in percent: market value minus book value, over
 * the book value's magnitude, signed (w4/1019); a zero basis is 0, as BQL's
 * `safediv`.
 */
function gainPercent(
  market: Record<string, string>,
  book: Record<string, string>,
): string {
  const basis = numberOf(book);
  if (basis.units === 0n) return "0";
  const magnitude = basis.units < 0n ? negate(basis) : basis;
  return textOf(
    normalized(
      times(
        quotient(plus(numberOf(market), negate(basis)), magnitude),
        HUNDRED,
      ),
    ),
  );
}

/** What one statement row is worth. */
type ValuedRow = {
  cells: unknown[];
  units: Record<string, string>;
  book: Record<string, string>;
  heldIn: string;
  price: string;
  market: Record<string, string>;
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
}

export type HoldingsValuation = (
  table: HoldingsTable,
  prices: readonly unknown[][],
) => ValuedHoldings;

/** The statements' helper columns, read here and not shown. */
const HELPER_COLUMNS = new Set(["currency", "cost_currency"]);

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
  return ({ headers, rows }, prices) => {
    const at = (name: string) => headers.indexOf(name);
    const [unitsAt, bookAt, currencyAt, heldAt] = [
      at("units"),
      at("book_value"),
      at("currency"),
      at("cost_currency"),
    ];
    const quoteOf = directivePrices(prices);
    const missing = new Set<string>();
    let valued: ValuedRow[] = rows.map((row) => {
      const units = moneyOf(row[unitsAt]);
      const book = moneyOf(row[bookAt]);
      const commodity = textCell(row[currencyAt]);
      const heldIn = textCell(row[heldAt]);
      const cells = row.filter(
        (_, index) => !HELPER_COLUMNS.has(headers[index]!),
      );
      const worth = { cells, units, book, heldIn, price: "" };
      if (heldIn === "" || commodity === "") return { ...worth, market: units };
      const held = decimalOf(units[commodity]);
      if (held === null) return { ...worth, market: book };
      const rate = quoteOf(commodity, heldIn);
      if (rate === null) {
        missing.add(`${commodity}→${heldIn}`);
        return { ...worth, market: book };
      }
      const market = times(held, rate);
      return {
        ...worth,
        price: textOf(rate),
        market: market.units === 0n ? {} : { [heldIn]: textOf(market) },
      };
    });
    let kept = headers.filter((header) => !HELPER_COLUMNS.has(header));
    if (options.byCostCurrency) {
      const groups = new Map<string, ValuedRow[]>();
      for (const row of valued) {
        groups.set(row.heldIn, [...(groups.get(row.heldIn) ?? []), row]);
      }
      kept = ["units", "book_value"];
      valued = [...groups.values()].map((group) => {
        const units = addMoney(...group.map((row) => row.units));
        const book = addMoney(...group.map((row) => row.book));
        return {
          cells: [units, book],
          units,
          book,
          heldIn: group[0]!.heldIn,
          price: "",
          market: addMoney(...group.map((row) => row.market)),
        };
      });
    }
    const output = kept.flatMap((header) =>
      header !== "book_value"
        ? [header]
        : [
            ...(options.price ? ["price"] : []),
            "book_value",
            "market_value",
            "unrealized_profit_pct",
          ],
    );
    const bookColumn = kept.indexOf("book_value");
    return {
      headers: output,
      rows: valued.map(({ cells, price, book, market }) =>
        cells.flatMap((cell, index) =>
          index !== bookColumn
            ? [cell]
            : [
                ...(options.price ? [price] : []),
                cell,
                market,
                gainPercent(market, book),
              ],
        ),
      ),
      missingPrices: [...missing].sort(),
    };
  };
}

/** Holdings: one row per lot. */
export const valueHoldings = holdingsValuation({ price: true });

/** Holdings by Account. */
export const valueHoldingsByAccount = holdingsValuation({ price: false });

/** Holdings by Currency. */
export const valueHoldingsByCurrency = holdingsValuation({ price: true });

/** Holdings by Cost Currency. */
export const valueHoldingsByCostCurrency = holdingsValuation({
  price: false,
  byCostCurrency: true,
});
