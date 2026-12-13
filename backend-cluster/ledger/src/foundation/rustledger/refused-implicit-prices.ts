import BigNumber from "bignumber.js";
import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { collectLedgerPlugins } from "./plugins/collect-plugins";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { loadedFiles } from "./source-slice";
import { STOCK_CURRENCY } from "./posting-syntax-errors";
import { withStockLines } from "./stock-lines";

/**
 * The prices `implicit_prices` drew from a transaction the ledger refuses
 * after the engine booked it (w31-routine/203).
 *
 * The ledger refuses an AVERAGE sale (w31-routine/183), a cost whose currency stock
 * cannot categorize (w31-routine/198), and a posting at cost that reduces a position
 * held without a cost (w31-routine/203) after the engine has booked them, and the
 * engine's `implicit_prices` has already drawn a price from each of their
 * postings. Stock refuses them while it books, before any plugin runs, so
 * they imply no price: a refused buy `1 QAV {10 USD}` left a 10 USD QAV
 * price in the prices, the price map and BQL's `#prices`.
 */

const IMPLICIT_PRICES = "beancount.plugins.implicit_prices";

/** A written `price` directive: its date, currency, number and quote. */
const PRICE = withStockLines(
  new RegExp(
    String.raw`^(${SOURCE_DATE})[ \t]+price[ \t]+(${STOCK_CURRENCY})[ \t]+([-+]?(?:\d[\d,]*(?:\.\d*)?|\.\d+))[ \t]+(${STOCK_CURRENCY})(?![A-Za-z0-9'._-])`,
    "gmu",
  ),
);

const priceKey = (
  date: string,
  currency: string,
  number: string,
  quote: string,
) =>
  [
    date,
    currency,
    new BigNumber(number.replace(/,/gu, "")).toFixed(),
    quote,
  ].join("\u0000");

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

/**
 * The prices a posting may imply: its price, else its cost. A reduction
 * implies no cost price, which this does not tell; the caller only removes a
 * price nothing else implies, so counting one more is safe.
 */
function implied(date: string, posting: Posting): string | undefined {
  const { units, price, cost } = posting;
  if (units === undefined) return undefined;
  if (price != null) {
    return priceKey(date, units.currency, price.number, price.currency);
  }
  const number = cost?.number;
  const value =
    number?.kind === "per_unit"
      ? number.value
      : number?.kind === "per_unit_from_total"
        ? number.per_unit
        : undefined;
  if (value === undefined || cost?.currency === undefined) return undefined;
  return priceKey(date, units.currency, value, cost.currency);
}

/**
 * `directives` without the prices `implicit_prices` drew from `refused`, the
 * transactions the ledger refuses although the engine booked them: a price
 * that only those imply, and no other transaction and no `price` directive in
 * the source gives. `directives` itself when the ledger does not load
 * `implicit_prices` or none is drawn from them.
 */
export function withoutRefusedImplicitPrices(
  directives: DirectiveJson[],
  refused: ReadonlySet<DirectiveJson>,
  files: FileMap,
  entryPoint: string,
): DirectiveJson[] {
  if (refused.size === 0) return directives;
  if (!collectLedgerPlugins(files[entryPoint]).includes(IMPLICIT_PRICES)) {
    return directives;
  }
  const drawn = new Set<string>();
  for (const directive of refused) {
    if (directive.type !== "transaction") continue;
    for (const posting of directive.postings) {
      const key = implied(directive.date, posting);
      if (key !== undefined) drawn.add(key);
    }
  }
  if (drawn.size === 0) return directives;
  for (const directive of directives) {
    if (directive.type !== "transaction" || refused.has(directive)) continue;
    for (const posting of directive.postings) {
      const key = implied(directive.date, posting);
      if (key !== undefined) drawn.delete(key);
    }
  }
  for (const file of loadedFiles(files, entryPoint)) {
    const text = files[file] ?? "";
    if (!text.includes("price")) continue;
    for (const match of text.matchAll(PRICE)) {
      drawn.delete(
        priceKey(sourceDateOf(match[1]!)!, match[2]!, match[3]!, match[4]!),
      );
    }
  }
  if (drawn.size === 0) return directives;
  return directives.filter(
    (directive) =>
      directive.type !== "price" ||
      !drawn.has(
        priceKey(
          directive.date,
          directive.currency,
          directive.amount.number,
          directive.amount.currency,
        ),
      ),
  );
}
