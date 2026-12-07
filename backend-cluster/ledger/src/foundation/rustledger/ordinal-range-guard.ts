import type { QueryResult } from "@rustledger/wasm";
import { blankBlockComments } from "./bql-guard-scans";
import { itemSpans, type KeyList, keyLists } from "./bql-key-lists";

/**
 * Out-of-range column ordinals in `GROUP BY` / `ORDER BY` / `PIVOT BY`
 * (w23-routine/187).
 *
 * Stock beanquery refuses a key-list ordinal that names no SELECT column
 * (`invalid ORDER-BY column index …`). rustledger 0.24.0 does the same for
 * small ordinals, but at or past 2^32 its ordinal reader is unreliable:
 * `GROUP BY 4294967296` traps the WASM instance (`unreachable`), while
 * neighboring magnitudes silently answer what was not asked (`GROUP BY
 * 4294967297` collapses every row into one group, `ORDER BY 4294967296`
 * sorts nothing), and past i64::MAX it cannot lex the numeral as an ordinal
 * and constant-folds it instead (`ORDER BY 9223372036854775808` sorts
 * nothing, `GROUP BY 99999999999999999999999` collapses every row into one
 * group, and `PIVOT BY 0` silently reads as column 1). The breakage is not
 * monotonic — magnitudes just below or at i64::MAX report out-of-range
 * loudly — but no real SELECT list has 2^32 columns, so every bare ordinal
 * at or past 2^32 is out of range by construction and is refused before it
 * runs, except i64::MAX itself, which the engine still reports loudly (and
 * which stays the engine's error). Each refusal answers a query the writer
 * did not ask, so: a bare numeral at or past 2^32 (other than i64::MAX) in
 * any of the three key lists, and `0` in a PIVOT BY (the sibling clauses
 * already refuse 0 loudly).
 *
 * Syntactic and abstaining on doubt: only a key-list item that is exactly a
 * numeral (an ORDER BY item may carry ASC/DESC) is judged, calls and
 * subqueries keep their own commas, and string literals and comments are
 * blanked first. Remove once the engine refuses these itself; the live check
 * in `scripts/verify-rustledger.ts` shows when.
 */
const I64_MAX = "9223372036854775807";
/** First magnitude the engine's ordinal reader stops reading reliably. */
const U32 = "4294967296";
const CLAUSE = /\b(group\s+by|order\s+by|pivot\s+by)\b/gi;
const LIST_END = /^(?:having|order\s+by|pivot\s+by|limit)\b/i;

export function ordinalRangeError(query: string): QueryResult | undefined {
  const blanked = blankBlockComments(query).replace(/'[^']*'|"[^"]*"/g, "''");
  const clauses = [...blanked.matchAll(CLAUSE)];
  const lists = keyLists(
    blanked,
    clauses.map((match) => (match.index as number) + match[0].length),
    LIST_END,
  );
  // The commas whose items to their list's end are judged already: for
  // every clause (1), or for a PIVOT BY too (2). Lists that hold one share
  // the rest of it (`bql-key-lists.ts`, w31-routine/379).
  const judged = new Map<number, number>();
  for (const [index, match] of clauses.entries()) {
    const clause = (match[1] as string).toLowerCase().replace(/\s+/g, " ");
    const strictness = clause === "pivot by" ? 2 : 1;
    for (const { start, end, comma } of itemSpans(lists[index] as KeyList)) {
      if (comma !== undefined) {
        if ((judged.get(comma) ?? 0) >= strictness) break;
        judged.set(comma, strictness);
      }
      const ordinal = ordinalItem(blanked, start, end);
      if (ordinal === undefined) continue;
      if (unreliableOrdinal(ordinal)) {
        return refusal(
          clause.toUpperCase(),
          ordinal,
          "is past the largest column index this engine reads reliably",
        );
      }
      if (clause === "pivot by" && /^0+$/.test(ordinal)) {
        return refusal(
          "PIVOT BY",
          ordinal,
          "is not a column: ordinals start at 1",
        );
      }
    }
  }
  return undefined;
}

const isSpace = (ch: string | undefined): boolean =>
  ch !== undefined && /\s/.test(ch);
const isDigit = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= "0" && ch <= "9";

/**
 * The numeral of the item from `start` to `end`, when the item trimmed is
 * exactly `/^(\d+)(?:\s+(?:asc|desc))?$/i`. It reads no further than the
 * first character that rules that out, so an item that holds a nested list
 * is not read through.
 */
function ordinalItem(
  text: string,
  start: number,
  end: number,
): string | undefined {
  let at = start;
  while (at < end && isSpace(text[at])) at += 1;
  const from = at;
  while (at < end && isDigit(text[at])) at += 1;
  if (at === from) return undefined;
  const numeral = text.slice(from, at);
  let rest = at;
  while (rest < end && isSpace(text[rest])) rest += 1;
  if (rest === end) return numeral;
  if (rest === at) return undefined;
  const order = /^(?:asc|desc)/i.exec(
    text.slice(rest, Math.min(end, rest + 4)),
  );
  if (order === null) return undefined;
  rest += order[0].length;
  while (rest < end && isSpace(text[rest])) rest += 1;
  return rest === end ? numeral : undefined;
}

/**
 * Whether a bare key-list ordinal's magnitude is one the engine reads
 * unreliably: at or past 2^32 it traps (`unreachable`) or silently
 * mis-answers at several magnitudes, so the guard owns the whole band.
 * i64::MAX itself is the one band member the engine still reports loudly,
 * and stays the engine's error.
 */
function unreliableOrdinal(digits: string): boolean {
  const n = digits.replace(/^0+(?=\d)/, "");
  if (n === I64_MAX) return false;
  if (n.length !== U32.length) return n.length > U32.length;
  return n >= U32;
}

function refusal(clause: string, ordinal: string, why: string): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `Invalid ${clause} column index ${ordinal}: it ${why}, and this query engine would silently mis-answer or fail instead of refusing. Use a column position within the SELECT list (starting at 1) or name the column.`,
        code: null,
        phase: "query",
        hint: `Replace ${clause} ${ordinal} with a SELECT column position from 1 or a column name.`,
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}
