import BigNumber from "bignumber.js";
import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { readCrossFileSource } from "./cross-file-order";
import { bookedNumber } from "./decimal-context";
import {
  DATED_HEADER,
  DIRECTIVE_SORT_ORDER,
  headerType,
} from "./entry-sort-order";
import { beancountPluginRuns } from "./plugins/collect-plugins";
import { pricesInAnotherCurrency } from "./mismatched-prices";
import {
  isGeneratedDirective,
  isUnbookedDirective,
} from "./plugins/provenance";
import { STOCK_CURRENCY } from "./posting-syntax-errors";
import { DATED_HEADER_TOKEN, SOURCE_DATE, sourceDateOf } from "./source-date";
import { loadedFiles, splitIntoBlocks } from "./source-slice";
import { withStockLines } from "./stock-lines";

/**
 * The prices stock's `implicit_prices` draws, and the order stock lists a
 * day's prices in (w31-routine/365, w31-routine/368).
 *
 * Stock's plugin keeps an inventory of its own for each account and walks the
 * booked postings in order. A posting draws its `@` price when it has one.
 * Otherwise it draws its cost, unless it reduces a position of the other sign
 * held at the very same cost: number, currency, date and label
 * (`MatchResult.REDUCED`). A (date, currency, number, quote) is drawn once,
 * whichever posting draws it again, and a `price` the source writes stays
 * beside it. Each drawn price carries its transaction's line, and stock sorts
 * a day's entries by line alone (`entry_sortkey`), so a drawn price sits right
 * after its transaction, among the day's written prices. The last of a day's
 * quotes of one pair is the day's quote.
 *
 * The engine lists a day's written prices first and the prices it draws
 * after them, in the order it reads its transactions (w31-routine/368). A `price HOOL
 * 110 USD` written below a same-day buy at `{100 USD}` is the day's last
 * quote in stock; the engine's last was the buy's 100. And of two same-day
 * buys in two files, stock's last quote is the one on the higher line, the
 * engine's the one in the file loaded last.
 *
 * Under `NONE` rustledger 0.24 left a posting that runs against the
 * account's holdings undated, and its `implicit_prices` read those undated
 * costs as one lot, so a buy back drew no price (w31-routine/260,
 * w31-routine/365). Since 0.25 the engine dates them and draws stock's
 * prices itself, and the prices are no longer drawn again here (w6/m14).
 *
 * {@link withStockImplicitPrices} lists each day's prices in stock's order.
 * A price the source does not write is the engine's. Only the days whose
 * quotes of one pair come in another order change: their prices are listed
 * at the end of the day's entries, where the engine's own drawn prices sit,
 * in stock's order. Remove the rule once the engine lists a drawn price by
 * its transaction's line; the live check in `scripts/implicit-price-order.ts`
 * shows when.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];
type Price = Extract<DirectiveJson, { type: "price" }>;

/**
 * Not one of stock's keywords where a currency could stand: `TRUE` is a bool,
 * while `TRUE-1` and `TRUEX` are currencies (`stock-syntax-errors.ts`).
 */
const NOT_KEYWORD = String.raw`(?!(?:TRUE|FALSE|NULL)(?![A-Z0-9'._-]*[A-Z0-9]))`;
const CURRENCY_TOKEN = String.raw`${NOT_KEYWORD}(?:${STOCK_CURRENCY})`;
/**
 * A written `price` directive: its date, base currency, and the rest of its
 * first line. Horizontal whitespace between the date, `price`, and base
 * currency is optional (`2026-09-10price HOOL 110 USD`,
 * `2026-09-10priceHOOL 110USD`, `2026-09-10price/CL 110 USD`; w31-routine/579);
 * a multi-character base currency may also run straight into `+` or `(`
 * (`2026-09-10 price HOOL+110 USD`, `2026-09-10 price HOOL(100+10) USD`),
 * whereas a single-letter capital currency requires whitespace after it.
 */
const PRICE_SOURCE = String.raw`^(${SOURCE_DATE})[ \t\r]*price[ \t\r]*(${CURRENCY_TOKEN}|[A-Z](?=[ \t\r]))(?:[ \t\r]+|(?=[+(]))([^\n]*)`;
/** A written `price` directive on any line of a normalized source file. */
const PRICE_LINE = withStockLines(new RegExp(PRICE_SOURCE, "gmu"));
/** {@link PRICE_LINE}, read from the start of one block. */
const PRICE_HEADER = new RegExp(PRICE_SOURCE, "u");
/**
 * The rest of a `price` line read as a plain number (with optional unary sign)
 * and its quote currency, followed only by whitespace and an optional `;`
 * comment. Whitespace between the number and quote currency is optional
 * (`110USD`, `110/CL`, `110X`; w31-routine/579). A single-letter quote
 * currency must be followed by horizontal whitespace or EOL (Beancount's
 * `CAPITAL` token rejects `110X;note` and `110X\r\n`).
 */
const PLAIN_AMOUNT = new RegExp(
  String.raw`^([-+]?)[ \t\r]*((?:\d[\d,]*\d|\d)(?:\.\d*)?)[ \t\r]*(?:(${CURRENCY_TOKEN})[ \t\r]*(?:;[^\n]*)?|([A-Z])(?:[ \t]+[ \t\r]*(?:;[^\n]*)?|$))$`,
  "u",
);
/**
 * A dated line, read from its start: its date and its keyword or flag
 * (matching {@link DATED_HEADER}, including date-glued headers like
 * `2026-09-12*"Buy"` and `2026-09-12txn"Buy"`; w31-routine/579).
 */
const DATED_LINE = withStockLines(
  new RegExp(
    String.raw`^(${SOURCE_DATE})[ \t\r]*(${DATED_HEADER_TOKEN})`,
    "gmu",
  ),
);

/** A number's value, so `100` and `100.00` are one, as Decimals are. */
const valueOf = (number: string) =>
  new BigNumber(number.replace(/,/gu, "")).toFixed();

export const priceKey = (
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

/** The pair a price key quotes: its currency and quote. */
const pairOf = (key: string) => {
  const [, currency, , quote] = key.split("\u0000");
  return `${currency}\u0000${quote}`;
};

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

/** What stock's `implicit_prices` draws from a stream. */
interface StockDraws {
  /** The prices, by key, in the order drawn. */
  prices: Map<string, Price>;
  /** The keys each transaction draws first, in its postings' order. */
  drawnBy: Map<DirectiveJson, string[]>;
}

/**
 * The prices stock's `implicit_prices` draws from the transactions it reads.
 * A transaction the ledger refuses never reaches it, nor one a fava plugin
 * added after the engine ran. `priceOf` reads a posting's `@` price.
 */
function stockDrawnPrices(
  directives: readonly DirectiveJson[],
  refused: ReadonlySet<DirectiveJson>,
  priceOf = (posting: Posting) => posting.price,
): StockDraws {
  const prices = new Map<string, Price>();
  const drawnBy = new Map<DirectiveJson, string[]>();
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
      const { units, cost } = posting;
      const price = priceOf(posting);
      if (units === undefined) continue;
      const number = bookedNumber(units.number);
      if (number === undefined || !number.isFinite()) continue;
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
      if (prices.has(key)) continue;
      prices.set(key, {
        type: "price",
        date: directive.date,
        currency: units.currency,
        amount: { number: amount.number, currency: amount.currency },
      });
      const keys = drawnBy.get(directive) ?? [];
      drawnBy.set(directive, keys);
      keys.push(key);
    }
  }
  return { prices, drawnBy };
}

/**
 * The transaction stock's `implicit_prices` draws `price` from: the first one
 * that draws its key. Stock gives the price that transaction's file and line,
 * so Fava opens the transaction's text for it (w31-routine/440).
 */
export function drawingTransaction(
  directives: readonly DirectiveJson[],
  price: Price,
): DirectiveJson | undefined {
  const key = keyOf(price);
  const { drawnBy } = stockDrawnPrices(directives, new Set());
  for (const [transaction, keys] of drawnBy) {
    if (keys.includes(key)) return transaction;
  }
  return undefined;
}

/**
 * Parse a normalized `price` directive header line into its canonical date,
 * base currency, and plain-amount key (`undefined` when the amount is an
 * expression or otherwise unreadable). Returns `undefined` when `text` does
 * not start with a `price` directive header.
 */
function parsePriceHeader(
  text: string,
): { date: string; currency: string; key?: string } | undefined {
  const match = PRICE_HEADER.exec(text);
  if (match === null) return undefined;
  const date = sourceDateOf(match[1]!)!;
  const currency = match[2]!;
  const amount = PLAIN_AMOUNT.exec(match[3]!);
  if (amount === null) return { date, currency };
  return {
    date,
    currency,
    key: priceKey(
      date,
      currency,
      `${amount[1]}${amount[2]}`,
      (amount[3] ?? amount[4])!,
    ),
  };
}

/**
 * The `price` directives the loaded files write, counted by key, and the
 * days and currencies of those whose number this does not read (an
 * expression): the engine's prices there are left as it drew them.
 */
export function writtenPrices(
  files: FileMap,
  entryPoint: string,
): { counts: Map<string, number>; unread: Set<string> } {
  const counts = new Map<string, number>();
  const unread = new Set<string>();
  for (const file of loadedFiles(files, entryPoint)) {
    const text = files[file] ?? "";
    if (!text.includes("price")) continue;
    for (const block of splitIntoBlocks(readCrossFileSource(text))) {
      if (!block.isDated) continue;
      const parsed = parsePriceHeader(block.text);
      if (parsed === undefined) continue;
      if (parsed.key === undefined) {
        unread.add(dayOf(parsed.date, parsed.currency));
        continue;
      }
      counts.set(parsed.key, (counts.get(parsed.key) ?? 0) + 1);
    }
  }
  return { counts, unread };
}

/**
 * A transaction or a written price on one day of the source: its line and
 * its file's place in the load order. A price has its key, or `null` where
 * its number is not read.
 */
interface SourceEntry {
  line: number;
  file: number;
  price?: string | null;
}

/**
 * The transactions and written prices on each of `days`, in the order stock
 * sorts them: by line alone, two on one line in load order.
 */
function sourceDays(
  files: FileMap,
  entryPoint: string,
  days: ReadonlySet<string>,
): Map<string, SourceEntry[]> {
  const entries = new Map<string, SourceEntry[]>();
  loadedFiles(files, entryPoint).forEach((name, file) => {
    for (const block of splitIntoBlocks(readCrossFileSource(files[name]!))) {
      if (!block.isDated) continue;
      const date = sourceDateOf(block.text);
      if (date === undefined || !days.has(date)) continue;
      const keyword = DATED_HEADER.exec(block.text)?.[1];
      if (keyword === undefined) continue;
      const type = headerType(keyword);
      const line = block.startLine + 1;
      if (type === "transaction") {
        dayList(entries, date).push({ line, file });
      } else if (type === "price") {
        const parsed = parsePriceHeader(block.text);
        dayList(entries, date).push({
          line,
          file,
          price: parsed?.key ?? null,
        });
      }
    }
  });
  for (const list of entries.values()) {
    list.sort(
      (left, right) => left.line - right.line || left.file - right.file,
    );
  }
  return entries;
}

/** One price of a day in stock's order: written, or drawn. */
interface Slot {
  key: string;
  written: boolean;
}

/**
 * A day's prices in stock's order: each written price at its line, each drawn
 * one right after the transaction that draws it. `transactions` are the day's
 * transactions in the stream's order, which is stock's. `undefined` when they
 * do not map one to one onto the source's, or a written number is not read.
 */
function stockDayOrder(
  entries: readonly SourceEntry[],
  transactions: readonly DirectiveJson[],
  drawnBy: ReadonlyMap<DirectiveJson, string[]>,
): Slot[] | undefined {
  const slots: Slot[] = [];
  let next = 0;
  for (const entry of entries) {
    if (entry.price === null) return undefined;
    if (entry.price !== undefined) {
      slots.push({ key: entry.price, written: true });
      continue;
    }
    const transaction = transactions[next];
    if (transaction === undefined) return undefined;
    next += 1;
    for (const key of drawnBy.get(transaction) ?? []) {
      slots.push({ key, written: false });
    }
  }
  return next === transactions.length ? slots : undefined;
}

/**
 * `directives` with the prices drawn from a posting whose price is in another
 * currency than its cost as stock draws them. The engine read the posting
 * without its price (`mismatched-prices.ts`) and drew its cost, or nothing
 * from a sale, where stock's plugin draws the price (w6/m14). `directives`
 * itself when the entry point does not run `implicit_prices` or no posting
 * has such a price.
 */
export function withMismatchedPricesDrawn(
  directives: DirectiveJson[],
  refused: ReadonlySet<DirectiveJson>,
  files: FileMap,
  entryPoint: string,
): DirectiveJson[] {
  if (
    beancountPluginRuns(files[entryPoint], "implicit_prices").length === 0 ||
    !directives.some(
      (directive) =>
        directive.type === "transaction" &&
        directive.postings.some(pricesInAnotherCurrency),
    )
  ) {
    return directives;
  }
  const engine = stockDrawnPrices(directives, refused, (posting) =>
    pricesInAnotherCurrency(posting) ? undefined : posting.price,
  ).prices;
  const stock = stockDrawnPrices(directives, refused).prices;
  const gone = new Set([...engine.keys()].filter((key) => !stock.has(key)));
  const left = new Map(writtenPrices(files, entryPoint).counts);
  const kept = directives.filter((directive) => {
    if (directive.type !== "price") return true;
    const key = keyOf(directive);
    const count = left.get(key) ?? 0;
    if (count > 0) {
      left.set(key, count - 1);
      return true;
    }
    return !gone.delete(key);
  });
  // At the end of their day, where the engine lists the prices it draws.
  const added = new Map<string, Price[]>();
  for (const [key, price] of stock) {
    if (!engine.has(key)) dayList(added, price.date).push(price);
  }
  return kept.flatMap((directive, at) => {
    if (kept[at + 1]?.date === directive.date) return [directive];
    return [directive, ...(added.get(directive.date) ?? [])];
  });
}

/** The list `byDay` holds for `date`, made empty the first time. */
function dayList<T>(byDay: Map<string, T[]>, date: string): T[] {
  const list = byDay.get(date) ?? [];
  byDay.set(date, list);
  return list;
}

const sameKeys = (left: string[], right: string[]) =>
  left.length === right.length && left.every((key, at) => key === right[at]);

/** `keys` as each pair's quotes in order: what decides a day's quote. */
function byPair(keys: readonly string[]): Map<string, string[]> {
  const pairs = new Map<string, string[]>();
  for (const key of keys) dayList(pairs, pairOf(key)).push(key);
  return pairs;
}

/** Whether each pair is quoted the same, in the same order. */
function samePairOrder(left: readonly string[], right: readonly string[]) {
  const leftPairs = byPair(left);
  const rightPairs = byPair(right);
  return (
    leftPairs.size === rightPairs.size &&
    [...leftPairs].every(([pair, keys]) =>
      sameKeys(keys, rightPairs.get(pair) ?? []),
    )
  );
}

/** Whether two lists hold the same keys, in any order. */
const sameCounts = (left: readonly string[], right: readonly string[]) =>
  sameKeys([...left].sort(), [...right].sort());

/**
 * `directives` with each day's prices in the order stock's `implicit_prices`
 * leaves them, when the entry point runs that plugin (`auto` too). `refused`
 * holds the transactions the ledger refuses. `directives` itself when nothing
 * changes.
 *
 * A day is reordered only when the engine drew the prices stock draws there,
 * so the engine's own set is kept; and only a day where a drawn quote sits
 * beside a written quote of its pair, or beside another drawn one from
 * another file, is read at all.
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
  const written = writtenPrices(files, entryPoint);
  const readable = (price: Price) =>
    !written.unread.has(dayOf(price.date, price.currency));
  // Each day's prices as listed, and the engine's drawn ones among them:
  // those the source does not write.
  const listed = new Map<string, Price[]>();
  const engine = new Map<Price, string>();
  const left = new Map(written.counts);
  for (const directive of directives) {
    if (directive.type !== "price" || !readable(directive)) continue;
    dayList(listed, directive.date).push(directive);
    const key = keyOf(directive);
    const count = left.get(key) ?? 0;
    if (count > 0) left.set(key, count - 1);
    else engine.set(directive, key);
  }
  const engineDays = new Map<string, string[]>();
  for (const [price, key] of engine) dayList(engineDays, price.date).push(key);
  // A day whose quote may differ: a drawn quote beside a written one of its
  // pair, or beside another drawn one in a ledger of several files. In one
  // file the engine draws in the order stock does.
  const severalFiles = loadedFiles(files, entryPoint).length > 1;
  const contested = [...engineDays.keys()].filter((date) => {
    const drawn = new Map<string, number>();
    const quoted = new Set<string>();
    for (const price of listed.get(date)!) {
      const pair = pairOf(keyOf(price));
      if (engine.has(price)) drawn.set(pair, (drawn.get(pair) ?? 0) + 1);
      else quoted.add(pair);
    }
    return [...drawn].some(
      ([pair, count]) => quoted.has(pair) || (severalFiles && count > 1),
    );
  });
  if (contested.length === 0) return directives;
  const stock = stockDrawnPrices(directives, refused);
  const stockDays = new Map<string, string[]>();
  for (const [key, price] of stock.prices) {
    if (readable(price)) dayList(stockDays, price.date).push(key);
  }
  const days = new Set(
    contested.filter((date) =>
      sameCounts(engineDays.get(date)!, stockDays.get(date) ?? []),
    ),
  );
  // The days with a written price are put in order by line.
  const writtenOn = (date: string) =>
    (listed.get(date) ?? []).filter((price) => !engine.has(price));
  const lined = new Set([...days].filter((date) => writtenOn(date).length > 0));
  const entries =
    lined.size === 0
      ? new Map<string, SourceEntry[]>()
      : sourceDays(files, entryPoint, lined);
  const transactions = new Map<string, DirectiveJson[]>();
  if (lined.size > 0) {
    for (const directive of directives) {
      if (
        directive.type === "transaction" &&
        lined.has(directive.date) &&
        !isGeneratedDirective(directive)
      ) {
        dayList(transactions, directive.date).push(directive);
      }
    }
  }
  // Each changed day's prices that go, and the ones listed in their place.
  const removed = new Set<DirectiveJson>();
  const placed: DirectiveJson[] = [];
  for (const date of [...days].sort()) {
    const prices = listed.get(date) ?? [];
    const drawnByStock = stockDays.get(date) ?? [];
    const writtenPricesOfDay = writtenOn(date);
    let order: Slot[] | undefined = drawnByStock.map((key) => ({
      key,
      written: false,
    }));
    if (writtenPricesOfDay.length > 0) {
      order = stockDayOrder(
        entries.get(date) ?? [],
        transactions.get(date) ?? [],
        stock.drawnBy,
      );
      const writtenKeys = (order ?? [])
        .filter((slot) => slot.written)
        .map((slot) => slot.key);
      if (!sameCounts(writtenKeys, writtenPricesOfDay.map(keyOf))) {
        order = undefined;
      }
    }
    // The source does not place the day's written prices: they stay as the
    // engine lists them.
    if (order === undefined) continue;
    if (
      samePairOrder(
        prices.map(keyOf),
        order.map((slot) => slot.key),
      )
    ) {
      continue;
    }
    // The written prices keep their objects, and a price both draw stays the
    // engine's own.
    const writtenLeft = new Map<string, Price[]>();
    const drawnLeft = new Map<string, Price[]>();
    for (const price of prices) {
      removed.add(price);
      dayList(engine.has(price) ? drawnLeft : writtenLeft, keyOf(price)).push(
        price,
      );
    }
    for (const { key, written: isWritten } of order) {
      placed.push(
        (isWritten
          ? writtenLeft.get(key)?.shift()
          : drawnLeft.get(key)?.shift()) ?? stock.prices.get(key)!,
      );
    }
  }
  if (placed.length === 0 && removed.size === 0) return directives;
  const result: DirectiveJson[] = [];
  let next = 0;
  for (const directive of directives) {
    if (removed.has(directive)) continue;
    // A day's prices close its entries, before its documents and closes, as
    // the engine's own drawn prices sit.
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
 * `directives` with each price `implicit_prices` drew at a figure the engine
 * divided from a total given stock's figure instead (w31-routine/377). `figures`
 * maps the {@link priceKey} a posting draws at, with the engine's number, to
 * stock's number for it (`stock-per-unit.ts`).
 *
 * Stock's parser divides `257.43 QAFXR @@ 356.91 USD` into a 28-digit
 * per-unit price, `1.386435147418715767393077730`, and its plugin draws that.
 * The engine draws its own 29-digit quotient, `…7299`, so the commodities,
 * the journal's `Price` rows and the price map behind `at_value` read a digit
 * stock never holds.
 *
 * A price the source writes keeps its number. Where it writes the engine's
 * very figure on that day, which copy was drawn is not known, and both stay
 * as they were. Stock draws a key once a day, so a drawn price that comes to
 * another drawn one's figure goes, unless the day writes a price of its
 * currency that this does not read. `directives` itself when none goes.
 */
export function withStockDrawnFigures(
  directives: DirectiveJson[],
  figures: ReadonlyMap<string, string>,
  files: FileMap,
  entryPoint: string,
): DirectiveJson[] {
  if (
    figures.size === 0 ||
    beancountPluginRuns(files[entryPoint], "implicit_prices").length === 0
  ) {
    return directives;
  }
  const written = writtenPrices(files, entryPoint);
  const left = new Map(written.counts);
  // Each drawn key, and whether a price was given stock's figure for it.
  const drawn = new Map<string, boolean>();
  const dropped = new Set<DirectiveJson>();
  for (const directive of directives) {
    if (directive.type !== "price") continue;
    const engineKey = keyOf(directive);
    const count = left.get(engineKey) ?? 0;
    if (count > 0) {
      left.set(engineKey, count - 1);
      continue;
    }
    const number = written.counts.has(engineKey)
      ? undefined
      : figures.get(engineKey);
    if (number !== undefined) {
      directive.amount = { ...directive.amount, number };
    }
    const key = keyOf(directive);
    const rewritten = number !== undefined;
    const before = drawn.get(key);
    if (
      before !== undefined &&
      (before || rewritten) &&
      !written.unread.has(dayOf(directive.date, directive.currency))
    ) {
      dropped.add(directive);
      continue;
    }
    drawn.set(key, before === true || rewritten);
  }
  return dropped.size === 0
    ? directives
    : directives.filter((directive) => !dropped.has(directive));
}

/**
 * Whether the snapshot may hold other prices, or another order of them, than
 * the engine's for BQL: the entry point runs `implicit_prices`, and a file
 * names the `NONE` booking method or writes a price on a day that has a
 * transaction. A screen; the snapshot says whether it does. Two same-day
 * buys in two files out of load order already send BQL to the snapshot's
 * stream (`cross-file-order.ts`).
 */
export function sourceMayDrawOtherPrices(
  files: FileMap,
  entryPoint: string,
): boolean {
  if (beancountPluginRuns(files[entryPoint], "implicit_prices").length === 0) {
    return false;
  }
  const sources = Object.values(files);
  if (sources.some((source) => source.includes('"NONE"'))) return true;
  const normalized = new Map<string, string>();
  const read = (source: string) => {
    let text = normalized.get(source);
    if (text === undefined) {
      text = readCrossFileSource(source);
      normalized.set(source, text);
    }
    return text;
  };
  const priced = new Set<string>();
  for (const source of sources) {
    if (!source.includes("price")) continue;
    for (const match of read(source).matchAll(PRICE_LINE)) {
      priced.add(sourceDateOf(match[1]!)!);
    }
  }
  if (priced.size === 0) return false;
  return sources.some((source) => {
    for (const match of read(source).matchAll(DATED_LINE)) {
      if (
        headerType(match[2]!) === "transaction" &&
        priced.has(sourceDateOf(match[1]!)!)
      ) {
        return true;
      }
    }
    return false;
  });
}
