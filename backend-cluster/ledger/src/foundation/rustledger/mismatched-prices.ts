import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import BigNumber from "bignumber.js";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
} from "./block-index";
import {
  mismatchedPrice,
  postingDecimals,
  type PostingDecimals,
} from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import { includeTraversalOrder } from "./source-slice";

/**
 * A price in another currency than its posting's cost, kept (w6/m14).
 *
 * Stock reports `10 HOOL {100 USD} @ 95 EUR` ("Cost and price currencies must
 * match") and books it as written, weighed at its cost, so the journal shows
 * the price and `implicit_prices` draws it. Since 0.25 the engine refuses the
 * line, so it is handed the posting without the price
 * (`stock-kept-lines.ts`), and {@link restoreMismatchedPrices} puts it back
 * on the booked posting. No text the engine reads can hold the price: the
 * stream written out for BQL leaves it out again
 * ({@link withoutMismatchedPrices}), and BQL's `price` column is null there,
 * a documented difference.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

/** Whether a file may write such a price: a cost's close, then an `@`. */
const COST_THEN_PRICE = /\}[ \t\r]*@/u;

/** Whether a posting of `files` has a price in another currency than its cost. */
export function writesMismatchedPrice(files: FileMap): boolean {
  return Object.values(files).some(
    (source) =>
      COST_THEN_PRICE.test(source) &&
      source
        .split("\n")
        .some(
          (line) =>
            COST_THEN_PRICE.test(line) && mismatchedPrice(line) !== undefined,
        ),
  );
}

/** Whether a booked posting's price is in another currency than its cost. */
export const pricesInAnotherCurrency = ({ cost, price }: Posting): boolean =>
  cost?.currency !== undefined &&
  price != null &&
  price.currency !== cost.currency;

/** A posting line with a cost, and the price it leaves off the posting. */
interface CostLine {
  account: string;
  units: PostingDecimals["units"];
  costCurrency: string | undefined;
  price: Posting["price"];
}

function readCostLine(text: string): CostLine | null | undefined {
  const read = postingDecimals(text);
  if (read === undefined) return undefined;
  if (read.cost === undefined) return null;
  return {
    account: read.account,
    units: read.units,
    costCurrency: read.cost.amount?.currency,
    price: COST_THEN_PRICE.test(text) ? mismatchedPrice(text) : undefined,
  };
}

/**
 * The postings booked from each of `lines`, a transaction's lines at cost in
 * order: the first left with the line's units, or a sale's lots, which come to
 * them. `undefined` when a line has none, so the transaction is another's.
 */
function bookedFrom(
  lines: readonly CostLine[],
  postings: readonly Posting[],
): Posting[][] | undefined {
  const left = postings.filter(
    (posting) => posting.cost != null && posting.units !== undefined,
  );
  const found: Posting[][] = [];
  for (const { account, units, costCurrency } of lines) {
    const own = left.filter(
      (posting) =>
        posting.account === account &&
        (units.currency ?? posting.units!.currency) ===
          posting.units!.currency &&
        (costCurrency ?? posting.cost!.currency) === posting.cost!.currency,
    );
    const number = units.number?.value;
    const whole = own.find(
      (posting) => number === undefined || number.eq(posting.units!.number),
    );
    let taken = whole === undefined ? [] : [whole];
    if (whole === undefined && number !== undefined) {
      let sum = new BigNumber(0);
      for (const lot of own) {
        taken.push(lot);
        sum = sum.plus(lot.units!.number);
        if (sum.eq(number)) break;
      }
      if (!sum.eq(number)) taken = [];
    }
    if (taken.length === 0) return undefined;
    taken.forEach((posting) => left.splice(left.indexOf(posting), 1));
    found.push(taken);
  }
  return left.length === 0 ? found : undefined;
}

/**
 * Writes each such price the source gives a posting back on the posting as
 * booked, in place. The engine's stream has no trace of the price, so on each
 * day that writes one, every transaction with a posting at cost claims the
 * first block, in include order, with its narration and its postings at cost:
 * a twin without the price keeps its own.
 */
export function restoreMismatchedPrices(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): void {
  const index = indexBlocks(files);
  const days = new Map<
    string,
    Array<{ narration: string; lines: CostLine[] }>
  >();
  const priced = new Set<string>();
  for (const file of includeTraversalOrder(files, entryPoint)) {
    for (const block of index.blocks(file)) {
      if (!block.isDated || !block.text.includes("{")) continue;
      const date = sourceDateOf(block.text);
      const lines = transactionPostings(block, readCostLine)?.flatMap(
        ({ read }) => read ?? [],
      );
      if (date === undefined || !lines?.length) continue;
      const day = days.get(date) ?? [];
      days.set(date, day);
      day.push({ narration: headerNarration(block) ?? "", lines });
      if (lines.some(({ price }) => price !== undefined)) priced.add(date);
    }
  }
  for (const directive of directives) {
    if (directive.type !== "transaction" || !priced.has(directive.date)) {
      continue;
    }
    if (!directive.postings.some(({ cost }) => cost != null)) continue;
    const day = days.get(directive.date)!;
    for (const [at, { narration, lines }] of day.entries()) {
      if (narration !== (directive.narration ?? "")) continue;
      const booked = bookedFrom(lines, directive.postings);
      if (booked === undefined) continue;
      day.splice(at, 1);
      lines.forEach(({ price }, line) => {
        if (price === undefined) return;
        booked[line]!.forEach((posting) => (posting.price = { ...price }));
      });
      break;
    }
  }
}

/** `directive` without the prices the engine would refuse to read back. */
export function withoutMismatchedPrices(
  directive: DirectiveJson,
): DirectiveJson {
  if (
    directive.type !== "transaction" ||
    !directive.postings.some(pricesInAnotherCurrency)
  ) {
    return directive;
  }
  return {
    ...directive,
    postings: directive.postings.map((posting) => {
      if (!pricesInAnotherCurrency(posting)) return posting;
      const { price: _price, ...rest } = posting;
      return rest;
    }),
  };
}
