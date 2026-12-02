import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { bodyLines, entryLocator, indexBlocks } from "./block-index";
import { unbookedTransactions } from "./book-errors";
import { postingAmounts } from "./posting-syntax-errors";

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
const PRICE_LEFT_OUT = /\}[ \t]*@@?[ \t]*(?:[A-Z/;\r]|$)/mu;

/**
 * Whether `line` writes a posting to `posting`'s account with a cost spec
 * and an `@` or `@@` price whose number is left out (`{10.00 USD} @ USD`).
 */
function leavesPriceOut(line: string, posting: Posting): boolean {
  if (!PRICE_LEFT_OUT.test(line)) return false;
  const read = postingAmounts(line);
  return (
    read !== undefined &&
    read.account === posting.account &&
    read.cost &&
    read.price !== undefined &&
    read.price.number === undefined
  );
}

/**
 * Stock Beancount fills one number a currency group leaves out, but not a
 * price on a posting held at cost: `interpolate_group` reports "Cannot infer
 * price for postings with units held at cost" on the posting's line
 * (`booking_full.py`), keeps the posting, and books it. rustledger 0.24.0
 * books the posting with no price at all and reports nothing, so a sale
 * written `-5 QAR {10.00 USD} @ USD` read clean on every surface, the price
 * the user typed silently gone (w31/219). This reports stock's error and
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
 * currency group` and books none of the group; this still reports its own
 * error on each such posting, so the ledger is refused there as well.
 * Remove the rule when the engine raises it; the live check in
 * `scripts/price-at-cost.ts` shows when.
 */
export function priceAtCostErrors(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  if (!Object.values(files).some((text) => PRICE_LEFT_OUT.test(text))) {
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
