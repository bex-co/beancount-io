import type { BeancountError, FileMap } from "@rustledger/wasm";
import { splitIntoBlocks } from "./source-slice";

/**
 * A dated directive the engine cannot parse a line of (w31/255).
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
 * reads, reaches the engine spaced (`withFlagsSpacedFromAccounts`, w31/256),
 * so it is no refused line. `verify:rustledger` fails once the raw engine
 * drops such a directive itself, which is the cue to delete this file.
 */

/** Each file's 0-based lines the engine raised a parse error on. */
function refusedLines(
  errors: readonly BeancountError[],
): Map<string, Set<number>> {
  const byFile = new Map<string, Set<number>>();
  for (const { code, file, line } of errors) {
    if (code !== "P0012" || !file || !line) continue;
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
