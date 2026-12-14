import { COST_INNER, postingStrayToken } from "./posting-syntax-errors";
import { endsInsideString, splitIntoBlocks } from "./source-slice";

/**
 * A transaction whose cost rustledger 0.24.0 reads short (w31-routine/242).
 *
 * Stock's grammar takes one number in a cost's amount before its `#` or
 * currency, and one after the `#`, so a thousands group written with a space
 * (`2 QAR {1 500.00 USD}`, `{{3 000.00 USD}}`, `{10 # 1 500 USD}`) is `syntax
 * error, unexpected NUMBER`, and so is a second cost or one after the price
 * (`{1 USD} {1500 USD}`, `@ 2 USD {3 USD}`, `unexpected LCURL`). Stock drops
 * the transaction. The engine keeps the first number, or the first cost, and
 * loads the posting clean, so the elided leg moved 2.00 USD where 3,000.00 USD
 * was written, and every balance, lot and gain built on it followed.
 *
 * So the engine never reads such a transaction: {@link withoutCostsReadShort}
 * blanks its lines, and `stockSyntaxErrors` reports stock's error at the
 * token stock stops on (`postingStrayToken`'s `readShort`). Blanked, the
 * transaction also takes no error of the engine's with it: when the scan's
 * first error in it is one only the engine reports, the short cost's error is
 * reported instead, so the transaction never leaves without a word.
 *
 * Syntactic, like the stock-syntax scan: a dated block's own lines are read
 * as posting lines, outside strings and comments. `yarn verify:rustledger`
 * fails once the raw engine refuses these costs itself, which is the cue to
 * delete this file.
 */

/**
 * A number, a `.` or a `)` and then a number or a `(` inside a cost's braces,
 * a brace after a closed cost, or one after a price: the cheap test before a
 * line is read.
 */
const MAYBE_READ_SHORT = new RegExp(
  String.raw`\{${COST_INNER}[\d.)][ \t]+[\d(]|\}[ \t]*\{|@[^\n;{}]*\{`,
  "u",
);

/** Whether `text` may hold a cost the engine reads short. */
export function mayReadCostShort(text: string): boolean {
  return MAYBE_READ_SHORT.test(text);
}

/**
 * The index in `lines`, a dated block's, of its first own line, from
 * `firstBodyLine`, that is a posting whose cost the engine reads short, or
 * `undefined` when none is.
 */
export function costReadShortLine(
  lines: readonly string[],
  firstBodyLine: number,
): number | undefined {
  let inString = false;
  for (let index = firstBodyLine; index < lines.length; index += 1) {
    const line = lines[index]!;
    const startedInString = inString;
    inString = endsInsideString(line, inString);
    if (startedInString || !MAYBE_READ_SHORT.test(line)) continue;
    if (postingStrayToken(line)?.readShort !== undefined) return index;
  }
  return undefined;
}

/**
 * `source` with each dated directive that holds a posting whose cost the
 * engine reads short blanked, its line breaks kept, so no line moves.
 */
export function withoutCostsReadShort(source: string): string {
  if (!MAYBE_READ_SHORT.test(source)) return source;
  let lines: string[] | undefined;
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated || !MAYBE_READ_SHORT.test(block.text)) continue;
    const firstBodyLine = block.headerEndLine - block.startLine + 1;
    if (
      costReadShortLine(block.text.split("\n"), firstBodyLine) === undefined
    ) {
      continue;
    }
    lines ??= source.split("\n");
    lines.fill("", block.startLine, block.endLine);
  }
  return lines === undefined ? source : lines.join("\n");
}
