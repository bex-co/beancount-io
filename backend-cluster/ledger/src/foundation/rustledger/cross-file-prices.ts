import type { FileMap } from "@rustledger/wasm";
import { SOURCE_DATE, sourceDateOf } from "./source-date";

/** A `price` line's date and the commodity it quotes. */
const PRICE_LINE_RE = new RegExp(
  String.raw`^(${SOURCE_DATE})[ \t]+price[ \t]+([^\s;]+)`,
  "gmu",
);

/**
 * Whether two files quote one commodity on the same day (w31/177). Stock keeps
 * a day's last quote by line number alone, across files (`entry_sortkey` holds
 * no file name). The engine lists a day's prices in load order instead, so its
 * prices table, `getprice`, `value` and `convert`, and backend-v2's holdings,
 * which read that table, kept the other file's quote. Such a ledger is queried
 * over the materialized stream, which is in stock's order. Cheap and loose: two
 * quote currencies, or a price-shaped line inside a string, is a false positive,
 * which only costs the materialized stream.
 */
export function sourceQuotesOneDayInTwoFiles(files: FileMap): boolean {
  const fileOf = new Map<string, string>();
  for (const [file, source] of Object.entries(files)) {
    // A leading byte-order mark would keep line 1 from starting with its date.
    const text = source.replace(/^\uFEFF/u, "");
    for (const [, date, commodity] of text.matchAll(PRICE_LINE_RE)) {
      const day = `${sourceDateOf(date ?? "")} ${commodity}`;
      const first = fileOf.get(day);
      if (first === undefined) fileOf.set(day, file);
      else if (first !== file) return true;
    }
  }
  return false;
}
