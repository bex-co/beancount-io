import type { DirectiveJson, FileMap, QueryResult } from "@rustledger/wasm";
import { directiveToText } from "./journal-serialize";
import { stockKeptEntries } from "./plugins/provenance";
import { quotedMetaInSource } from "./source-meta-quoting";

/**
 * Plain BQL `PRINT` as stock beanquery prints it (w31/322).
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
 * quoted, as the source wrote it (w31/257), and a cost or price written as a
 * total reads stock's per-unit figure (w31/265).
 *
 * Retire this when the engine's own `PRINT` keeps them: `verify:rustledger`
 * shows the engine's rows still lose the lot cost (w6/016).
 */
export function isPlainPrint(query: string): boolean {
  return /^\s*print\s*;?\s*$/i.test(query);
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
