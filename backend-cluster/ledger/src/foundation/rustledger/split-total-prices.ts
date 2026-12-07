import BigNumber from "bignumber.js";
import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { indexBlocks, transactionPostings } from "./block-index";
import {
  divided,
  postingDecimals,
  STOCK_CURRENCY,
  type Decimal,
} from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import { loadedFiles } from "./source-slice";
import { rejoin } from "./uncosted-reductions";

/**
 * A `@@` total price on a sale the engine books against several lots
 * (w31-routine/206).
 *
 * Stock's parser turns a total price into a per-unit one before anything is
 * booked: it divides `@@ T` by the posting's `|units|` in Python's `Decimal`
 * context (`grammar.py`, `posting`). When booking then splits the sale over
 * several lots, every lot's posting keeps that one per-unit price. rustledger
 * 0.24.0 splits first and divides the total by each split posting's own
 * units, so `-4 QARXT {} @@ 60 USD` across two 2-unit lots read `@ 30 USD` on
 * both, where stock reads `@ 15 USD`, and a 3 + 1 split of `@@ 70 USD` read
 * `23.33… USD` and `70 USD` where stock reads `17.5 USD` on both. A reduction
 * weighs at cost, so the balances stayed right, but every reading of the
 * price did not: the journal, BQL's `price`, the capital gains built from it,
 * `sellgains` (which refused a correct sale) and `implicit_prices`.
 *
 * {@link withSplitTotalPrices} writes stock's per-unit price over each such
 * `@@` (`@@ 60 USD` becomes `@ 15 USD`, kept at the exponent Python's
 * division leaves, so `@@ 60.00 USD` becomes `@ 15.00 USD`) and the parse
 * books the source again. A posting is one such when its transaction's booked
 * stream holds two or more consecutive postings of its account, commodity
 * and price currency, each at cost and priced at the total over its own
 * units, whose units add up to the posting's. A `@@` that books one lot, an
 * augmentation, and a `@` price are left as written. A `@@` that leaves its
 * currency out takes the cost's, as stock's booking gives it, and is written
 * with it (w31-routine/300). Remove the rule when the engine divides the total before
 * it splits; the live check in `scripts/split-total-prices.ts` shows when.
 */

const LINE_BREAK = /\r?\n/u;
/** A cost spec closed and a total price after it, as a screen. */
const TOTAL_PRICE_AT_COST = /\}[ \t]*@@/u;
/** A `@@` total price, its number (an expression too) and its currency. */
const TOTAL_PRICE = new RegExp(
  String.raw`@@[^;\r\n]*?(?:${STOCK_CURRENCY})(?![A-Za-z0-9'._-])`,
  "uy",
);
/** A `@@` total price that leaves its currency out, up to a comment. */
const BARE_TOTAL_PRICE = /@@[^;\r\n]*/uy;

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** A posting line written with a cost spec and a `@@` total price. */
interface TotalPriceLine {
  file: string;
  /** 1-based. */
  line: number;
  /** Where its braces end on the line: the `@@` comes after. */
  costEnd: number;
  account: string;
  currency: string;
  units: Decimal;
  total: Decimal;
  /** `undefined` where the line leaves it out, for the cost's (w31-routine/300). */
  priceCurrency: string | undefined;
}

/** Whether any loaded file writes a total price after a cost spec. */
export function maySplitTotalPrice(
  files: FileMap,
  entryPoint: string,
): boolean {
  return loadedFiles(files, entryPoint).some((file) =>
    TOTAL_PRICE_AT_COST.test(files[file] ?? ""),
  );
}

/** Every loaded posting line with a cost spec and a `@@` price, by date. */
function totalPriceLines(
  files: FileMap,
  entryPoint: string,
): Map<string, TotalPriceLine[]> {
  const found = new Map<string, TotalPriceLine[]>();
  const index = indexBlocks(files);
  for (const file of loadedFiles(files, entryPoint)) {
    if (!TOTAL_PRICE_AT_COST.test(files[file] ?? "")) continue;
    for (const block of index.blocks(file)) {
      if (!TOTAL_PRICE_AT_COST.test(block.text)) continue;
      const date = sourceDateOf(block.text);
      if (date === undefined) continue;
      const list = found.get(date) ?? [];
      for (const { line, read } of transactionPostings(
        block,
        postingDecimals,
      ) ?? []) {
        const { cost, price, units } = read;
        if (
          cost === undefined ||
          price?.total !== true ||
          price.number === undefined ||
          price.number.value.isNegative() ||
          units.number === undefined ||
          units.number.value.isZero() ||
          units.currency === undefined
        ) {
          continue;
        }
        list.push({
          file,
          line,
          costEnd: cost.to,
          account: read.account,
          currency: units.currency,
          units: units.number,
          total: price.number,
          priceCurrency: price.currency,
        });
      }
      if (list.length > 0) found.set(date, list);
    }
  }
  return found;
}

/** Whether the engine's per-leg division of `total` gives `price` for `units`. */
function pricedPerLeg(price: string, units: string, total: BigNumber): boolean {
  const product = new BigNumber(price).times(new BigNumber(units).abs());
  const slack = BigNumber.max(product.abs(), total.abs())
    .times("1e-25")
    .plus("1e-27");
  return product.minus(total).abs().isLessThanOrEqualTo(slack);
}

/**
 * The price currency of two or more consecutive legs `transaction` books
 * `written` as, each priced at the total over its own units, adding up to
 * its units; `undefined` when it books no such legs. A price that leaves its
 * currency out is in its cost's.
 */
function splits(
  transaction: Transaction,
  written: TotalPriceLine,
): string | undefined {
  const { postings } = transaction;
  const total = written.total.value;
  const units = written.units.value;
  const leg = (at: number) => {
    const posting = postings[at];
    return (
      posting !== undefined &&
      posting.account === written.account &&
      posting.cost != null &&
      posting.units?.currency === written.currency &&
      posting.price != null &&
      posting.price.currency ===
        (written.priceCurrency ?? posting.cost.currency) &&
      pricedPerLeg(posting.price.number, posting.units.number, total)
    );
  };
  for (let start = 0; start < postings.length; start += 1) {
    let sum = new BigNumber(0);
    for (let at = start; leg(at); at += 1) {
      sum = sum.plus(postings[at]!.units!.number);
      if (sum.isEqualTo(units)) {
        if (at > start) return postings[at]!.price!.currency;
        break;
      }
    }
  }
  return undefined;
}

/**
 * `files` with stock's per-unit price written over each `@@` total price the
 * engine split across lots in `directives` (see the module comment), or
 * `undefined` when it split none. No line moves.
 *
 * `directives` is the engine's booking of `files`.
 */
export function withSplitTotalPrices(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): FileMap | undefined {
  if (!maySplitTotalPrice(files, entryPoint)) return undefined;
  const byDate = totalPriceLines(files, entryPoint);
  // Each line split, and its price currency.
  const split = new Map<TotalPriceLine, string>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const written of byDate.get(directive.date) ?? []) {
      if (split.has(written)) continue;
      const currency = splits(directive, written);
      if (currency !== undefined) split.set(written, currency);
    }
  }
  if (split.size === 0) return undefined;
  const lines = new Map<string, string[]>();
  for (const [written, currency] of split) {
    let text = lines.get(written.file);
    if (text === undefined) {
      text = files[written.file]!.split(LINE_BREAK);
      lines.set(written.file, text);
    }
    const line = text[written.line - 1]!;
    const at = line.indexOf("@@", written.costEnd);
    if (at < 0) continue;
    const pattern =
      written.priceCurrency === undefined ? BARE_TOTAL_PRICE : TOTAL_PRICE;
    pattern.lastIndex = at;
    const price = pattern.exec(line)?.[0].trimEnd();
    if (price === undefined) continue;
    const perUnit = divided(written.total, {
      value: written.units.value.abs(),
      exponent: written.units.exponent,
    })!;
    const number = perUnit.value.toFixed(Math.max(0, -perUnit.exponent));
    text[written.line - 1] =
      `${line.slice(0, at)}@ ${number} ${currency}${line.slice(at + price.length)}`;
  }
  const result: FileMap = { ...files };
  for (const [file, text] of lines) {
    result[file] = rejoin(files[file]!, text);
  }
  return result;
}
