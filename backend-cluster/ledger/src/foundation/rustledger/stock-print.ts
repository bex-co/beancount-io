import type { QueryResult } from "@rustledger/wasm";

/** Any BQL `PRINT` statement, plain or with a `FROM` (w6/m14). */
export function isPrint(query: string): boolean {
  return /^\s*print\b/i.test(query);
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
 * A `PRINT` result as text, the way stock's shell writes it (w31-routine/418):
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
      // The engine's own PRINT opens a transaction's row with a blank line
      // (w6/m14); the gap below is stock's.
      const text = String(cell).replace(/^\n+/, "");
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
