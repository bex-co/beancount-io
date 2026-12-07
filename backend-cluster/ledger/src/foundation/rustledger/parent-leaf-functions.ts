import { type ArgSpan, callSpans } from "./bql-call-args";

/**
 * BQL `parent()` and `leaf()` read as stock reads them (w31-routine/210).
 *
 * Stock beancount's `parent()` is the text before the last `:`, `''` for a
 * one-component name and NULL for an empty one. Its `leaf()` is the text after
 * the last `:`, and NULL for an empty name. rustledger 0.24.0 reads
 * `parent('Assets')` as NULL and `leaf('')` as `''`. A real account has two or
 * more components, so `parent(account)` agrees with stock, but a chain does
 * not: on `Assets:Cash`, `parent(parent(account))` is `''` in stock and NULL
 * in the engine, so `WHERE parent(parent(account)) = ''` matched nothing
 * (w31-routine/164).
 *
 * The engine has no `CASE`, and `coalesce(parent(x), '')` would turn
 * `parent('')` into `''` too. But `grepn(pattern, text, n)` reads the n-th
 * group of the first match, and NULL when nothing matches or the text is NULL.
 * `grep(pattern, text)` reads the match itself. So:
 *
 * - `parent(x)` runs as `grepn(STOCK_PARENT_PATTERN, x, 1)`. The lazy group
 *   stops before the last `:` when there is one (`A:B:C` gives `A:B`, `A:`
 *   gives `A`, `:B` gives `''`). It reads `''` when there is none (`Assets`).
 *   An empty text matches neither branch and reads NULL.
 * - `leaf(x)` runs as `leaf(grep('(?s).+', x))`, which passes the whole text
 *   when there is any, and NULL when it is empty.
 *
 * Each passes its argument once, so each call in a chain adds a fixed length.
 * Every call is rewritten, in every clause and over every table, because the
 * reading does not depend on the rows. A name after `.` or a word character,
 * or inside a string literal, is not a call. The engine's query path runs
 * this after the guards. When the rewritten query fails, the query runs again
 * as written, so `parent(1)` reports PARENT and not GREPN. The result keeps the
 * column names of the query as written. The BQL oracle pins the answers against
 * stock (`scripts/bql-oracle/`, `source: w31-routine/164` and `w31-routine/210`). Remove this
 * once the engine reads both edges as stock does: `verify:rustledger` checks
 * the raw engine and fails when it does.
 */
export const STOCK_PARENT_PATTERN = "(?s)^(.*?)(?::[^:]*|[^:]+)$";

const NONEMPTY_PATTERN = "(?s).+";

type Edit = { start: number; end: number; text: string };

/** `query` with every `parent()` and `leaf()` call read as stock reads it. */
export function withStockParentLeaf(query: string): string {
  // Each edit replaces a call's own name or parenthesis, so no two overlap,
  // nested calls included.
  const edits: Edit[] = [];
  for (const { start, args } of callSpans(query, "parent")) {
    const open = (args[0] as ArgSpan).start;
    const close = (args[args.length - 1] as ArgSpan).end;
    edits.push(
      { start, end: open, text: `grepn('${STOCK_PARENT_PATTERN}', ` },
      { start: close, end: close + 1, text: ", 1)" },
    );
  }
  for (const { args } of callSpans(query, "leaf")) {
    const open = (args[0] as ArgSpan).start;
    const close = (args[args.length - 1] as ArgSpan).end;
    edits.push(
      { start: open - 1, end: open, text: `(grep('${NONEMPTY_PATTERN}', ` },
      { start: close, end: close + 1, text: "))" },
    );
  }
  if (edits.length === 0) return query;
  edits.sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    out += query.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return out + query.slice(cursor);
}
