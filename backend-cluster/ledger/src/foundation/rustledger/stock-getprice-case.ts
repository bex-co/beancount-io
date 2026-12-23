import {
  type ArgSpan,
  callSpans,
  unwrappedStringLiteral,
} from "./bql-call-args";
import { applyEdits, type Edit } from "./bql-select-scopes";

/**
 * BQL `getprice(base, quote[, date])` with currencies in any case (w6/050).
 *
 * Stock beanquery 0.2.0 looks up `(base.upper(), quote.upper())`. rustledger
 * 0.25.0 looks up the text as given, so `getprice('eur', 'usd')` read NULL,
 * which says the ledger holds no such price. So a currency written as a
 * string literal runs in upper case, and any other one, such as a column or a
 * metadata value, runs inside the engine's `upper()`, which reads NULL for a
 * NULL.
 *
 * The query path runs this on the text it hands the engine and on the text it
 * runs again when that fails; the column names come from the query as written.
 * The BQL oracle pins the answers (`scripts/bql-oracle/`, `source: w6/050`),
 * and `verify:rustledger` fails once the raw engine reads any case itself:
 * this can go then.
 */
export function withStockGetpriceCase(query: string): string {
  const edits: Edit[] = [];
  for (const { args } of callSpans(query, "getprice")) {
    if (args.length !== 2 && args.length !== 3) continue;
    for (const currency of args.slice(0, 2) as [ArgSpan, ArgSpan]) {
      const literal = unwrappedStringLiteral(query, currency);
      if (literal !== undefined) {
        const text = query.slice(literal.start, literal.end);
        if (text !== text.toUpperCase()) {
          edits.push({ ...literal, text: text.toUpperCase() });
        }
      } else if (query.slice(currency.start, currency.end).trim() !== "") {
        // Insertions only, so a call nested in this one stays balanced.
        edits.push(
          { start: currency.start, end: currency.start, text: "upper(" },
          { start: currency.end, end: currency.end, text: ")" },
        );
      }
    }
  }
  return applyEdits(query, edits);
}
