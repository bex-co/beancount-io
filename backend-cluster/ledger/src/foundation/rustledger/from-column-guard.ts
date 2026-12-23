import type { QueryResult } from "@rustledger/wasm";
import { blankCommentsAndStrings } from "./bql-guard-scans";
import { ANY_TABLE_COLUMN } from "./stock-table-columns";

/**
 * `FROM balance`, `FROM units` and a SELECT's `FROM "<column>" …` (w6/m14).
 *
 * Stock beanquery 0.2.0 reads a bare `FROM <name>` as a filter on that
 * column, and refuses both of these: `units` is no column of its postings
 * table (`column "units" not found`), and `balance` is an inventory, which
 * has no truth value (`NotImplementedError`). rustledger 0.24.0 errored too
 * (`table 'units' does not exist`). Since 0.25 the engine reads the name as
 * a column filter in every form, so `FROM units` keeps every row and
 * `FROM balance` none, silently. Refused before the query runs, as stock
 * refuses it (`bql-from-fold.ts` leaves both names out of its fold).
 *
 * A comparison is refused too, as in stock (`FROM units IS NULL`,
 * `FROM balance > 0`). Stock does answer `FROM balance IS [NOT] NULL`, but a
 * FROM here has no running balance yet, so the engine reads it NULL on every
 * row and answers the opposite; its WHERE reads the balance, as stock's does.
 *
 * Grouping parentheses (`FROM (units)`) are the same filter, which stock
 * refuses the same way. A call (`FROM units(position) …`) or a longer name is
 * not the column.
 * Remove once the engine refuses both names; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const FROM_NAME = /\bfrom\s+(?:\(\s*)*(balance|units)\b(?!\s*[(.])/iu;

/** `IS [NOT] NULL` after the name and its closing parentheses. */
const NULL_TEST = /^[\s)]*is\s+(?:not\s+)?null(?![\w$])/iu;

/** A `FROM` before a string: the double-quoted name a SELECT reads as a table. */
const FROM_BEFORE_QUOTE = /\bfrom\s+(?=')/giu;
/** An operator or expression keyword: a filter, not a table name, follows. */
const FILTER_START =
  /\s*(?:[=!<>~+\-*/%[]|(?:and|or|in|is|not|between)(?![\w$]))/iuy;

/**
 * The query error for a `FROM balance` or `FROM units`, or `undefined`. The
 * dashboard recognizes each by its opening words (`FROM_COLUMN_PATTERN` in
 * `bql/lib/query-error.ts`): change both together.
 */
export function fromColumnError(query: string): QueryResult | undefined {
  const blanked = blankCommentsAndStrings(query, true);
  const quoted = quotedFromFilter(query, blanked);
  if (quoted !== undefined) {
    return refusal(
      `Quoted identifiers are not supported after FROM: stock beanquery reads FROM "${quoted}" as a table name and refuses the filter (syntax error), while this engine reads the ${quoted} column. Use the bare column name (${quoted}) instead of the quoted spelling.`,
      `Write FROM ${quoted} … with the column bare.`,
    );
  }
  const match = FROM_NAME.exec(blanked);
  if (match === null) return undefined;
  const name = (match[1] as string).toLowerCase();
  if (name === "units") {
    return refusal(
      '`FROM units` reads a `units` column, which stock beanquery does not have: it refuses the query (column "units" not found in table "postings").',
      "Use units(position) for a posting's units, or filter on number or currency, such as FROM number > 0.",
    );
  }
  if (NULL_TEST.test(blanked.slice(match.index + match[0].length))) {
    return refusal(
      "`FROM balance` cannot be tested for NULL on this query engine: it has no running balance until after FROM, so the answer would be the opposite of stock beanquery's.",
      "Write the test in WHERE, such as WHERE balance IS NOT NULL.",
    );
  }
  return refusal(
    "`FROM balance` filters on the running balance, an inventory, which has no truth value and compares with nothing: stock beanquery refuses the query.",
    "Filter on a posting's own columns, such as FROM number > 0 or WHERE account ~ 'Assets'.",
  );
}

/**
 * The column a SELECT's `FROM "<column>" <operator>` names, if the query has
 * one. Stock reads a quoted name after a SELECT's `FROM` as a table and
 * refuses the filter (`syntax error`), where 0.25 reads the column
 * (`FROM "payee" = payee`): refused, as the quoted column guard refused it on
 * 0.24 (w31-routine/524, w6/m14). BALANCES and JOURNAL, whose `FROM` takes no
 * table, read the column on both sides.
 */
function quotedFromFilter(query: string, blanked: string): string | undefined {
  if (!/^\s*select\b/iu.test(blanked)) return undefined;
  for (const match of blanked.matchAll(FROM_BEFORE_QUOTE)) {
    const open = match.index + match[0].length;
    if (query[open] !== '"') continue;
    const close = blanked.indexOf("'", open + 1);
    if (close === -1) continue;
    const name = query.slice(open + 1, close);
    FILTER_START.lastIndex = close + 1;
    if (ANY_TABLE_COLUMN.has(name) && FILTER_START.test(blanked)) return name;
  }
  return undefined;
}

function refusal(message: string, hint: string): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint,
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
