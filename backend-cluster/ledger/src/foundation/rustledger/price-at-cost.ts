import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { bodyLines, entryLocator, indexBlocks } from "./block-index";
import { unbookedTransactions } from "./book-errors";
import { postingAmounts } from "./posting-syntax-errors";
import { withStockLines } from "./stock-lines";

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

/** Stock's error for a price that leaves its number out at a cost. */
const PRICE_AT_COST = "Cannot infer price for postings with units held at cost";

/**
 * A cost spec's close, then an `@` or `@@` with no number after it: a
 * currency, a comment or the line's end. A ledger with none skips the rule,
 * and a line with none is no such posting.
 */
const PRICE_LEFT_OUT = withStockLines(/\}[ \t]*@@?[ \t]*(?:[A-Z/;\r]|$)/mu);

/**
 * Whether `text` may write a price with no number after a cost spec
 * (`{10.00 USD} @ USD`): text with none holds no such posting.
 */
export const mayLeavePriceOut = (text: string): boolean =>
  PRICE_LEFT_OUT.test(text);

/**
 * Whether `line` writes a posting to `posting`'s account, a buy or a sale as
 * it is where the line writes its units (the engine may split a sale across
 * lots), with a cost spec and an `@` or `@@` price whose number is left out
 * (`{10.00 USD} @ USD`). Stock's parser drops a `@@` price on a posting that
 * leaves its units out, with an error of its own (w31-routine/220).
 */
function leavesPriceOut(line: string, posting: Posting): boolean {
  if (!mayLeavePriceOut(line)) return false;
  const read = postingAmounts(line);
  return (
    read !== undefined &&
    read.account === posting.account &&
    (read.units === undefined ||
      read.units.isNegative() === posting.units?.number.startsWith("-")) &&
    read.cost &&
    read.price !== undefined &&
    read.price.number === undefined &&
    !(read.price.total && read.units === undefined)
  );
}

/**
 * Stock Beancount fills one number a currency group leaves out, but not a
 * price on a posting held at cost: `interpolate_group` reports "Cannot infer
 * price for postings with units held at cost" on the posting's line
 * (`booking_full.py`), keeps the posting, and books it. rustledger 0.24.0
 * books the posting with no price at all and reports nothing, so a sale
 * written `-5 QAR {10.00 USD} @ USD` read clean on every surface, the price
 * the user typed silently gone (w31-routine/219). This reports stock's error and
 * books nothing differently.
 *
 * The booked stream carries no trace of the price, so each posting at cost
 * that the engine booked without one is looked for in the source: in the
 * first unclaimed dated block that day, in include order, holding a line
 * that writes it with a price left out. A posting with no such line is no
 * error. A transaction the engine did not book is skipped, since stock
 * reports its booking error and never interpolates that group. Stock books
 * before plugins run, so `directives` is the stream before them.
 *
 * Where the group leaves a second number out too (a blank leg, units left
 * out, another such price), stock reports `Too many missing numbers for
 * currency group` instead and books none of the group (w31-routine/220):
 * `auto-postings.ts` finds that group by the same text, and the parse drops
 * this rule's errors on its postings. `files` is the source booked, where a
 * failed group that leaves another group booked is commented out. Remove
 * the rule when the engine raises it; the live check in
 * `scripts/price-at-cost.ts` shows when.
 */
export function priceAtCostErrors(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  if (!Object.values(files).some(mayLeavePriceOut)) {
    return [];
  }
  const index = indexBlocks(files);
  const locate = entryLocator(files, entryPoint, index);
  const unbooked = new Set(unbookedTransactions(errors, directives));
  const found: BeancountError[] = [];
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const held = directive.postings.filter(
      (posting) => posting.cost !== undefined && posting.price === undefined,
    );
    if (held.length === 0) continue;
    // Claimed even when not booked, so a twin that day does not take it.
    const at = locate(directive.date, (line) =>
      held.some((posting) => leavesPriceOut(line, posting)),
    );
    if (at === null || unbooked.has(directive)) continue;
    const block = index.at(at.file, at.line);
    const lines = block === undefined ? [] : bodyLines(block);
    for (const posting of held) {
      const line = lines.findIndex(({ text }) => leavesPriceOut(text, posting));
      if (line === -1) continue;
      found.push({
        message: PRICE_AT_COST,
        code: "PRICE_AT_COST",
        phase: "validate",
        hint: null,
        file: at.file,
        line: lines.splice(line, 1)[0]!.line,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      });
    }
  }
  return found;
}
