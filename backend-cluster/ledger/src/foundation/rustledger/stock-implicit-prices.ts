import BigNumber from "bignumber.js";
import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { DIRECTIVE_SORT_ORDER } from "./entry-sort-order";
import { beancountPluginRuns } from "./plugins/collect-plugins";
import {
  isGeneratedDirective,
  isUnbookedDirective,
} from "./plugins/provenance";
import { STOCK_CURRENCY } from "./posting-syntax-errors";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { loadedFiles } from "./source-slice";

/**
 * The prices stock's `implicit_prices` draws, on a ledger whose `"NONE"` lots
 * the engine left undated (w31/365).
 *
 * Stock's plugin keeps an inventory of its own for each account and walks the
 * booked postings in order. A posting draws its `@` price when it has one.
 * Otherwise it draws its cost, unless it reduces a position of the other sign
 * held at the very same cost: number, currency, date and label
 * (`MatchResult.REDUCED`). A (date, currency, number, quote) is drawn once,
 * whichever posting draws it again, and a `price` the source writes stays
 * beside it.
 *
 * Under `NONE` stock books each costed posting as written and dates it on its
 * transaction's day. The engine leaves a posting that runs against the
 * account's holdings undated, and its own `implicit_prices` reads those
 * undated costs as one lot (w31/260). After `2 QA {100 USD}`, a sale
 * `-2 QA {100 USD} @ 120 USD` and a buy back `2 QA {100 USD}`, it read the
 * buy back as a reduction of the sale and drew no 100 USD price, so the
 * holding was valued at the sale's 120. The other way round, a sale written
 * at a lot's very cost and date reduces that lot in stock and draws nothing;
 * undated, it drew the cost again.
 *
 * {@link withStockImplicitPrices} draws stock's prices from the booked stream,
 * whose `NONE` lots are dated by then, and makes the engine's drawn prices
 * those. A price the source does not write is the engine's. Only the days
 * whose drawn prices differ, or come in another order, change: their engine
 * prices go, and stock's are placed at the end of the day's entries, in the
 * order stock draws them, where the engine's own drawn prices sit. Remove
 * this with `none-lot-dates.ts`, once the engine dates those lots; the live
 * check in `scripts/none-implicit-prices.ts` shows when.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];
type Price = Extract<DirectiveJson, { type: "price" }>;

/** A written `price` directive: its date, currency and the rest of its line. */
const PRICE_LINE = new RegExp(
  String.raw`^(${SOURCE_DATE})[ \t]+price[ \t]+(${STOCK_CURRENCY})[ \t]+([^\r\n;]*)`,
  "gmu",
);
/** The rest of a `price` line read as a plain number and its quote. */
const PLAIN_AMOUNT = new RegExp(
  String.raw`^([-+]?[\d,]*\.?\d+|[-+]?[\d,]+\.?)[ \t]+(${STOCK_CURRENCY})(?![A-Za-z0-9'._-])`,
  "u",
);

/** A number's value, so `100` and `100.00` are one, as Decimals are. */
const valueOf = (number: string) =>
  new BigNumber(number.replace(/,/gu, "")).toFixed();

const priceKey = (
  date: string,
  currency: string,
  number: string,
  quote: string,
) => [date, currency, valueOf(number), quote].join("\u0000");

const keyOf = (price: Price) =>
  priceKey(
    price.date,
    price.currency,
    price.amount.number,
    price.amount.currency,
  );

/** The date and currency of a price, which an unread written one covers. */
const dayOf = (date: string, currency: string) => `${date}\u0000${currency}`;

/** A posting's per-unit cost as booked. */
function perUnitCost(posting: Posting): string | undefined {
  const number = posting.cost?.number;
  if (number?.kind === "per_unit") return number.value;
  if (number?.kind === "per_unit_from_total") return number.per_unit;
  return undefined;
}

/**
 * Whether adding `units` to the position held at `lot` reduces it, as stock's
 * `Inventory.add_amount` tells: a position at that key of the other sign.
 * The position is updated, and dropped when it nets to zero.
 */
function reduces(
  held: Map<string, BigNumber>,
  lot: string,
  units: BigNumber,
): boolean {
  const position = held.get(lot);
  if (position === undefined) {
    if (!units.isZero()) held.set(lot, units);
    return false;
  }
  const total = position.plus(units);
  if (total.isZero()) held.delete(lot);
  else held.set(lot, total);
  return position.lt(0) !== units.lt(0);
}

/**
 * The prices stock's `implicit_prices` draws from the transactions it reads,
 * by key, in the order it draws them. A transaction the ledger refuses never
 * reaches it, nor one a fava plugin added after the engine ran.
 */
function stockDrawnPrices(
  directives: readonly DirectiveJson[],
  refused: ReadonlySet<DirectiveJson>,
): Map<string, Price> {
  const drawn = new Map<string, Price>();
  const inventories = new Map<string, Map<string, BigNumber>>();
  for (const directive of directives) {
    if (
      directive.type !== "transaction" ||
      refused.has(directive) ||
      isUnbookedDirective(directive) ||
      isGeneratedDirective(directive)
    ) {
      continue;
    }
    for (const posting of directive.postings) {
      const { units, cost, price } = posting;
      if (units === undefined) continue;
      const number = new BigNumber(units.number);
      if (!number.isFinite()) continue;
      const perUnit = perUnitCost(posting);
      let reduced = false;
      if (perUnit !== undefined && cost?.currency !== undefined) {
        const held = inventories.get(posting.account) ?? new Map();
        inventories.set(posting.account, held);
        const lot = [
          units.currency,
          valueOf(perUnit),
          cost.currency,
          cost.date ?? "",
          cost.label ?? "",
        ].join("\u0000");
        reduced = reduces(held, lot, number);
      }
      const amount =
        price != null
          ? price
          : perUnit !== undefined && cost?.currency !== undefined && !reduced
            ? { number: perUnit, currency: cost.currency }
            : undefined;
      if (amount === undefined) continue;
      const key = priceKey(
        directive.date,
        units.currency,
        amount.number,
        amount.currency,
      );
      if (drawn.has(key)) continue;
      drawn.set(key, {
        type: "price",
        date: directive.date,
        currency: units.currency,
        amount: { number: amount.number, currency: amount.currency },
      });
    }
  }
  return drawn;
}

/**
 * The `price` directives the loaded files write, counted by key, and the
 * days and currencies of those whose number this does not read (an
 * expression): the engine's prices there are left as it drew them.
 */
function writtenPrices(
  files: FileMap,
  entryPoint: string,
): { counts: Map<string, number>; unread: Set<string> } {
  const counts = new Map<string, number>();
  const unread = new Set<string>();
  for (const file of loadedFiles(files, entryPoint)) {
    const text = files[file] ?? "";
    if (!text.includes("price")) continue;
    for (const match of text.matchAll(PRICE_LINE)) {
      const date = sourceDateOf(match[1]!)!;
      const amount = PLAIN_AMOUNT.exec(match[3]!);
      if (amount === null) {
        unread.add(dayOf(date, match[2]!));
        continue;
      }
      const key = priceKey(date, match[2]!, amount[1]!, amount[2]!);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return { counts, unread };
}

/** The list `byDay` holds for `date`, made empty the first time. */
function dayList(byDay: Map<string, string[]>, date: string): string[] {
  const list = byDay.get(date) ?? [];
  byDay.set(date, list);
  return list;
}

const sameKeys = (left: string[], right: string[]) =>
  left.length === right.length && left.every((key, at) => key === right[at]);

/**
 * `directives` with the prices stock's `implicit_prices` draws in place of
 * the engine's, when the entry point runs that plugin (`auto` too).
 * `refused` holds the transactions the ledger refuses. `directives` itself
 * when the two draw the same prices.
 */
export function withStockImplicitPrices(
  directives: DirectiveJson[],
  refused: ReadonlySet<DirectiveJson>,
  files: FileMap,
  entryPoint: string,
): DirectiveJson[] {
  if (beancountPluginRuns(files[entryPoint], "implicit_prices").length === 0) {
    return directives;
  }
  const stock = stockDrawnPrices(directives, refused);
  const written = writtenPrices(files, entryPoint);
  const readable = (price: Price) =>
    !written.unread.has(dayOf(price.date, price.currency));
  // The engine's drawn prices: those the source does not write.
  const engine = new Map<Price, string>();
  const left = new Map(written.counts);
  for (const directive of directives) {
    if (directive.type !== "price" || !readable(directive)) continue;
    const key = keyOf(directive);
    const count = left.get(key) ?? 0;
    if (count > 0) left.set(key, count - 1);
    else engine.set(directive, key);
  }
  // Each day's drawn prices, in the order drawn. A day changes when the two
  // differ: a price one draws and the other does not, the engine's drawn
  // twice, or the same drawn in another order, which decides the day's last
  // quote.
  const engineDays = new Map<string, string[]>();
  for (const [price, key] of engine) dayList(engineDays, price.date).push(key);
  const stockDays = new Map<string, string[]>();
  for (const [key, price] of stock) {
    if (readable(price)) dayList(stockDays, price.date).push(key);
  }
  const days = new Set(
    [...engineDays.keys(), ...stockDays.keys()].filter(
      (date) =>
        !sameKeys(engineDays.get(date) ?? [], stockDays.get(date) ?? []),
    ),
  );
  if (days.size === 0) return directives;
  // Where both draw a price, it stays the engine's own.
  const shared = new Map<string, Price>();
  for (const [price, key] of engine) {
    if (!shared.has(key)) shared.set(key, price);
  }
  const placed = [...stock]
    .filter(([, price]) => days.has(price.date) && readable(price))
    .map(([key, price]) => shared.get(key) ?? price)
    .sort((left, right) => left.date.localeCompare(right.date));
  const result: DirectiveJson[] = [];
  let next = 0;
  for (const directive of directives) {
    if (
      directive.type === "price" &&
      engine.has(directive) &&
      days.has(directive.date)
    ) {
      continue;
    }
    // A day's drawn prices close its entries, before its documents and
    // closes, as the engine's own sit.
    while (
      next < placed.length &&
      (placed[next]!.date < directive.date ||
        (placed[next]!.date === directive.date &&
          (DIRECTIVE_SORT_ORDER[directive.type] ?? 0) > 0))
    ) {
      result.push(placed[next]!);
      next += 1;
    }
    result.push(directive);
  }
  result.push(...placed.slice(next));
  return result;
}

/**
 * Whether the snapshot may hold other prices than the engine draws for BQL:
 * the entry point runs `implicit_prices` and a file names the `NONE`
 * booking method. A screen; the snapshot says whether it does.
 */
export function sourceMayDrawOtherPrices(
  files: FileMap,
  entryPoint: string,
): boolean {
  return (
    beancountPluginRuns(files[entryPoint], "implicit_prices").length > 0 &&
    Object.values(files).some((source) => source.includes('"NONE"'))
  );
}
