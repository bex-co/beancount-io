import type { BeancountError, FileMap } from "@rustledger/wasm";
import { stockTokenAt } from "./posting-syntax-errors";
import {
  LINE_START_MAYBE_REFUSED_DATE_RE,
  refusedDates,
} from "./refused-dates";
import { splitIntoBlocks } from "./source-slice";
import { withStrayQuotesMasked } from "./stray-quotes";
import { SKIPPED_LINE } from "./tag-lines";
import { withStockLines } from "./stock-lines";

/**
 * A dated directive the engine cannot parse a line of (w31-routine/255).
 *
 * Beancount's parser drops a directive at its first syntax error, so none of
 * it counts: `bean-check`, `bea check` and Fava leave a transaction holding
 * `source: bank`, `hello world`, `Expenses:Food  10.00 usd`, `$10.00` or
 * `10,00 USD` out of every balance. rustledger 0.24.0 skips the line or the
 * token it cannot read, raises `parse error: unexpected input` (`P0012`) and
 * keeps the rest: `10.00 usd` booked as `10.00 USD`, `10,00 USD` as `10 USD`,
 * and a `balance` after the entry passed where stock's failed.
 *
 * So the engine is handed each dated directive it raised a parse error on any
 * line of blank, its line breaks kept ({@link withoutParseRefusedDirectives},
 * run by `ledgerFromFiles` in `engine.ts` on a load that reports a syntax
 * error), and its postings leave every balance, BQL and the journal, as stock
 * leaves them. The engine's located errors stand; `stockSyntaxErrors` gives
 * stock's words where its lexer or the line's first token says them.
 *
 * A posting flag written against its account (`!Assets:Cash`), which stock
 * reads, the engine reads too since 0.25 (w31-routine/256, w6/m14), so it is
 * no refused line. `verify:rustledger` fails once the raw engine drops such a
 * directive itself, which is the cue to delete this step.
 *
 * Stock's parser drops a dated directive at the line below it too, when that
 * line stands at column 0 and stock's lexer refuses the token it starts with
 * (w31-routine/270, {@link withoutDirectivesAboveRefusedLines}), and at any error of
 * its own that the engine reads past, which `stockSyntaxErrors` finds
 * (`** "Cafe"`, `Expenses:Food:`, w31-routine/274, {@link withoutDirectivesStockDrops}).
 */

/**
 * What the engine says, since 0.25, of a posting that writes a `filename` or
 * `lineno` of its own, both of which Beancount sets: stock reports it and
 * keeps the transaction, so its lines are no refused ones (w6/m14).
 */
export const KEPT_DUPLICATE_KEY =
  /duplicate posting metadata field `(?:filename|lineno)`/u;

/** Each file's 0-based lines the engine raised a parse error on. */
function refusedLines(
  errors: readonly BeancountError[],
): Map<string, Set<number>> {
  const byFile = new Map<string, Set<number>>();
  for (const { code, file, line, message } of errors) {
    if (code !== "P0012" || !file || !line) continue;
    if (KEPT_DUPLICATE_KEY.test(message)) continue;
    const lines = byFile.get(file) ?? new Set<number>();
    lines.add(line - 1);
    byFile.set(file, lines);
  }
  return byFile;
}

/**
 * `files` (what the engine parsed) with each dated directive that holds a line
 * of `errors` (the engine's located parse errors in them) blanked, line
 * breaks kept, so no line moves; `files` itself when there is none.
 */
export function withoutParseRefusedDirectives(
  files: FileMap,
  errors: readonly BeancountError[],
): FileMap {
  let blanked: FileMap | undefined;
  for (const [file, refused] of refusedLines(errors)) {
    const source = files[file];
    if (source === undefined) continue;
    let lines: string[] | undefined;
    for (const block of splitIntoBlocks(source)) {
      if (!block.isDated) continue;
      const holds = block.text
        .split("\n")
        .some((_, at) => refused.has(block.startLine + at));
      if (!holds) continue;
      lines ??= source.split("\n");
      lines.fill("", block.startLine, block.endLine);
    }
    if (lines === undefined) continue;
    blanked ??= { ...files };
    blanked[file] = lines.join("\n");
  }
  return blanked ?? files;
}

/**
 * `files` with each line range of `dropped` (by file, 0-based `[start, end)`)
 * blank, line breaks kept: the dated directives stock's parser drops at an
 * error only `stockSyntaxErrors` finds (`directivesStockDrops`, w31-routine/274).
 * Stock drops a directive at its first syntax or lexer error, whoever
 * locates it; rustledger 0.24.0 books `2026-02-01 ** "Cafe" "Latte"`, a
 * posting to `Expenses:Food:` or `5.00 USD,` without a word, so a balance
 * after it passed where stock's failed. `files` itself when every line is
 * blank already.
 */
export function withoutDirectivesStockDrops(
  files: FileMap,
  dropped: ReadonlyMap<string, ReadonlyArray<readonly [number, number]>>,
): FileMap {
  let blanked: FileMap | undefined;
  for (const [file, ranges] of dropped) {
    const source = files[file];
    if (source === undefined) continue;
    const lines = source.split("\n");
    let changed = false;
    for (const [start, end] of ranges) {
      for (let at = start; at < end && at < lines.length; at += 1) {
        if (lines[at] === "") continue;
        lines[at] = "";
        changed = true;
      }
    }
    if (!changed) continue;
    blanked ??= { ...files };
    blanked[file] = lines.join("\n");
  }
  return blanked ?? files;
}

const SKIPPED_LINE_RE = new RegExp(`^${SKIPPED_LINE}`, "u");

/**
 * Whether stock's lexer refuses the token `line` starts with (w31-routine/270), read
 * as a column-0 line outside a string with its stray quotes masked: an
 * invalid token (`remember`, `Amex`, `café`, `$4.50`, `=`, `X` ending the
 * file), a number whose commas stock refuses (`1,00`, `12,,345`, see
 * `stockReadsCommas`) or a date that is no calendar day (`2026-13-45`). A blank line, an indented one, a `;` comment, a
 * line Beancount skips and a string start with none.
 *
 * backend-v2 restates the rule, so that `appendLedgerText` places no new
 * directive straight above such a line (`refusesLineStart` in
 * `backend-cluster/backend-v2/src/features/ledger/utils/refused-line-start.ts`,
 * w31-routine/271); packages share no code. Each package's tests keep an identical
 * table of lines and stock's verdicts (`__tests__/refused-line-starts.ts`)
 * and run it through their own copy, so a rule added to one copy belongs in
 * the other.
 */
export function refusesLineStart(line: string, endsFile: boolean): boolean {
  const first = line[0];
  if (
    first === undefined ||
    first === " " ||
    first === "\t" ||
    first === "\r" ||
    first === ";" ||
    first === '"' ||
    SKIPPED_LINE_RE.test(line)
  ) {
    return false;
  }
  const token = stockTokenAt(line, 0, endsFile);
  if (token === undefined) return true;
  return (
    token.name === "DATE" && refusedDates(line.slice(0, token.end)).length > 0
  );
}

/**
 * A column-0 line that may start with a token stock's lexer refuses: with no
 * digit (but a number with a comma), blank, `;`, `#` or character a line
 * Beancount skips starts with, and with no statement's keyword. The cheap
 * test before a file's blocks are read.
 */
const MAYBE_REFUSED_LINE_START = withStockLines(
  /^(?:(?!(?:option|plugin|include|pushtag|poptag|pushmeta|popmeta)[ \t])[^\d \t\r\n;*:!&?%#]|\d[\d,]*,)/mu,
);

/** Whether `written` may hold a column-0 line that starts with a token stock's lexer refuses. */
export function mayRefuseALineStart(written: string): boolean {
  if (MAYBE_REFUSED_LINE_START.test(written)) return true;
  for (const [line] of written.matchAll(LINE_START_MAYBE_REFUSED_DATE_RE)) {
    if (refusesLineStart(line, false)) return true;
  }
  return false;
}

/**
 * Each dated directive of `source` (a file as the engine is handed it so far,
 * its lines where `written`'s are), as its 0-based `[start, end)` lines, whose
 * block ends straight above a column-0 line of `written` that starts with a
 * token stock's lexer refuses ({@link refusesLineStart}, w31-routine/270): those
 * {@link withoutDirectivesAboveRefusedLines} blanks. `parse-errors.ts` hands
 * the engine each alone, so the errors it raises on their lines are reported
 * (w31-routine/344).
 */
export function directivesAboveRefusedLines(
  source: string,
  written: string,
): Array<readonly [number, number]> {
  if (!mayRefuseALineStart(written)) return [];
  const read = withStrayQuotesMasked(written).split("\n");
  const ranges: Array<readonly [number, number]> = [];
  for (const block of splitIntoBlocks(source)) {
    const below = read[block.endLine];
    if (
      block.isDated &&
      below !== undefined &&
      refusesLineStart(below, block.endLine === read.length - 1)
    ) {
      ranges.push([block.startLine, block.endLine]);
    }
  }
  return ranges;
}

/**
 * `source` (a file as the engine is handed it so far, its lines where
 * `written`'s are) with each dated directive blanked, line breaks kept, whose
 * block ends straight above a column-0 line of `written` that starts with a
 * token stock's lexer refuses ({@link refusesLineStart}, w31-routine/270).
 *
 * Stock's lexer hands its parser an error for such a token, and the parser,
 * which still needs the token to tell whether the directive above goes on,
 * drops that directive with it: `remember to ask for a receipt` typed under a
 * transaction leaves the transaction out of every balance in `bean-check`,
 * `bea check` and Fava, and so does `Amex card`, `$4.50 paid` or a
 * `2026-13-45` header under it. Only the directive's own indented lines may
 * stand between them, an indented `;` comment included. A blank or
 * whitespace-only line, a column-0 `;` comment or a line Beancount skips ends
 * the directive first, and a line whose first token stock reads (`TODO`,
 * `12`, `- x`, `Assets:Cash`, a tag) ends it too: the parser's error comes
 * after. rustledger 0.24.0 skips the line and keeps the directive.
 * `stockSyntaxErrors` reports stock's lexer errors on the line, which stand in
 * for the engine's parse error there, and each in the directive. Stock's
 * parser reports the directive's own first syntax error before the line
 * drops it (`4.50 USD 2.00`), so the engine's parse errors on its lines are
 * read from it handed alone (`directivesAboveRefusedLineErrors`, w31-routine/344).
 * Run in `parseableFiles` right after the stray quotes and tag lines are read.
 * `verify:rustledger` fails once the raw engine drops the directive itself,
 * which is the cue to delete this step.
 */
export function withoutDirectivesAboveRefusedLines(
  source: string,
  written: string,
): string {
  const ranges = directivesAboveRefusedLines(source, written);
  if (ranges.length === 0) return source;
  const lines = source.split("\n");
  for (const [start, end] of ranges) lines.fill("", start, end);
  return lines.join("\n");
}
