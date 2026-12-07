import type { DirectiveJson, FileMap, QueryResult } from "@rustledger/wasm";
import { directiveToText } from "./journal-serialize";
import { stockKeptEntries } from "./plugins/provenance";
import { quotedMetaInSource } from "./source-meta-quoting";

/**
 * Plain BQL `PRINT` as stock beanquery prints it (w31-routine/322).
 *
 * rustledger 0.24.0's `format_directive` writes a posting's account and units
 * and a few header fields of each other directive, and escapes no string. Its
 * `PRINT` dropped lot costs, prices, metadata, posting flags, booking methods,
 * balance tolerances, custom values and `pad` lines, and wrote a `"` in a
 * payee as it stands, so the ledger it printed did not reload: 212 of the
 * example ledger's transactions no longer balanced. The rows here are the
 * entries stock keeps from the booked directives the snapshot holds, the
 * stream BQL itself reads, one row per directive in stock's order, written by
 * the plaintext export's printer. A quoted number or date in metadata stays
 * quoted, as the source wrote it (w31-routine/257), and a cost or price written as a
 * total reads stock's per-unit figure (w31-routine/265).
 *
 * Retire this when the engine's own `PRINT` keeps them: `verify:rustledger`
 * shows the engine's rows still lose the lot cost (w6/016).
 */
export function isPlainPrint(query: string): boolean {
  return /^\s*print\s*;?\s*$/i.test(query);
}

/**
 * The word the printer (`directiveToText`) writes after the date of each
 * directive but a transaction, whose place holds its flag.
 */
const DIRECTIVE_WORDS = new Set([
  "open",
  "close",
  "commodity",
  "balance",
  "pad",
  "note",
  "document",
  "price",
  "event",
  "query",
  "custom",
]);

function printedKind(text: string): string {
  const word = /^\S+ (\S+)/.exec(text)?.[1] ?? "";
  return DIRECTIVE_WORDS.has(word) ? word : "transaction";
}

/**
 * A plain `PRINT` result as text, the way stock's shell writes it (w31-routine/418):
 * its `beancount` format, `printer.print_entries`, not the text table. Each
 * directive as it is, a blank line before every transaction and commodity
 * and wherever the directive type changes; no header, rule or padding. The
 * table sized one column to the longest directive and padded every other to
 * it, so on the example ledger the text was 92% spaces.
 */
export function stockPrintText(result: QueryResult): string {
  let previous: string | undefined;
  return result.rows
    .map(([cell]) => {
      const text = String(cell);
      const kind = printedKind(text);
      const gap =
        kind === "transaction" ||
        kind === "commodity" ||
        (previous !== undefined && kind !== previous);
      previous = kind;
      return `${gap ? "\n" : ""}${text.replace(/\n*$/, "\n")}`;
    })
    .join("");
}

/** The `PRINT` result for `directives`, the snapshot of `files`. */
export function stockPrintResult(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): QueryResult {
  const quotedMeta = quotedMetaInSource(files, entryPoint);
  return {
    columns: ["directive"],
    rows: stockKeptEntries(directives).map((directive) => [
      directiveToText(directive, {
        stockFigures: true,
        quotedInSource:
          quotedMeta &&
          ((key, value) => quotedMeta(directive.date, key, value)),
      }),
    ]),
    errors: [],
  };
}
