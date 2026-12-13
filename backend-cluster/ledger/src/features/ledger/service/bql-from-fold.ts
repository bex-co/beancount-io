import { matchFromKeyword } from "./bql-scan";

/**
 * Postings columns whose `FROM <name>` folds on every stock form (w23-routine/116).
 *
 * Stock beanquery 0.2.0 resolves an unquoted FROM name column-first, then
 * falls back to a table, identically in every clause form (w23-routine/124 verified
 * this against its source and by execution). Our engine instead resolves by
 * form: a bare `;`-terminated or `)`-terminated name folds, while bare-EOF and
 * with-clause names resolve tables only. So `FROM payee;` folds here (as on
 * stock) but `FROM payee LIMIT 1` table-errors (stock folds).
 *
 * This set is the empirically fold-shaped names: each folds on stock's
 * with-clause form (rows, or stock's silent empty-fold) AND folds on our
 * `;`/`(`, so routing every form through the fold matches stock — except the
 * seven empty-shape members (`cost_currency`, `cost_date`, `cost_label`,
 * `cost_number`, `links`, `posting_flag`, `price`), where our engine counts
 * the empty fold as `[[0]]` while stock returns no rows (known [0]-vs-[]
 * shape, w23-routine/blocked/022 class). Deliberately excluded, with what they do
 * instead:
 *
 * - `accounts` — the one dual (a table and a postings column). Deliberately
 *   table-first in every unquoted form, a decision of the owner (w23-routine/124,
 *   2026-10-30): the CLI's shipped contract (w3-routine/247, w3-routine/398, w5/560) already
 *   resolves it to the table, and `bea`, MCP, REST and GraphQL stay
 *   consistent. This is a known divergence from stock 0.2.0, which folds the
 *   unquoted name to postings (34 rows where we return the 12 accounts);
 *   quoted `FROM "accounts"` is the table on both.
 * - `balance` — stock crashes (`NotImplementedError`); our `;`-fold drops
 *   every row the filter keeps. Excluded, so every form errors loudly.
 * - `cost`, `units` — not stock columns at all (stock errors with a
 *   did-you-mean); excluded, so every form errors loudly.
 * - `filename`, `lineno`, `meta` — stock folds them, but our engine yields
 *   0 natively even on the bare-`;` path (source locations and meta are not
 *   tracked through the engine, w23-routine/blocked/022 class), so they sat in this
 *   set returning silent `[[0]]`. Excluded (w23-routine/125), so every form errors
 *   loudly instead of miscounting.
 * - `id`, `location` — same native-zero gap (stock folds, engine yields 0);
 *   never in the set, loud on every path already.
 * - `transaction`, keywords (`open`/`close`/`clear`), tables, and anything
 *   else — never folded here; untouched, loud on every path already.
 *
 * Case-sensitive: columns are (w23-routine/blocked/022), so `PAYEE` is not `payee`.
 * Pinned against the live engine by `verify:rustledger`, which fails loudly
 * if a set member stops folding or a table starts, and asserts every
 * member's native count against the stock oracle (w23-routine/125).
 */
export const FOLD_COLUMNS: ReadonlySet<string> = new Set([
  "account",
  "cost_currency",
  "cost_date",
  "cost_label",
  "cost_number",
  "currency",
  "date",
  "day",
  "description",
  "entry",
  "flag",
  "links",
  "month",
  "narration",
  "number",
  "other_accounts",
  "payee",
  "position",
  "posting_flag",
  "price",
  "tags",
  "type",
  "weight",
  "year",
]);

/**
 * Case-insensitive BQL boolean/null literals valid as bare `FROM` entry
 * filters (`FROM TRUE`, `FROM FALSE`, `FROM NULL`, w31-routine/523).
 *
 * Raw `@rustledger/wasm` 0.24.0 evaluates bare `)`- and `;`-terminated
 * `FROM TRUE`/`FALSE`/`NULL` as entry filters, while bare-EOF and with-clause
 * forms (`FROM TRUE LIMIT 2`, `FROM FALSE`, `FROM NULL`) misparse the literal
 * as a missing table name (`table 'TRUE' does not exist`). Wrapping them as
 * `FROM (TRUE)` / `FROM (FALSE)` / `FROM (NULL)` enters the entry-filter
 * expression grammar and matches stock beanquery 0.2.0.
 */
export const FOLD_LITERALS: ReadonlySet<string> = new Set([
  "true",
  "false",
  "null",
]);

/**
 * Routes every bare-EOF and with-clause `FROM <column>` or `FROM <literal>`
 * through the entry-filter expression grammar.
 *
 * For a {@link FOLD_COLUMNS} name or a case-insensitive {@link FOLD_LITERALS}
 * keyword (`TRUE`, `FALSE`, `NULL`, w31-routine/523), the engine folds bare
 * `;`-terminated, `)`-terminated, and parenthesized (`FROM (<name>)`) forms as
 * postings entry filters, while bare-EOF (`FROM payee`, `FROM FALSE`) and
 * with-clause (`FROM payee LIMIT 1`, `FROM TRUE LIMIT 2`, `FROM payee WHERE …`,
 * `FROM payee ORDER BY …`) forms misparse `<name>` as a table name and
 * table-error.
 *
 * Wrapping the name in parentheses — `FROM (<column>)` — forces the engine's
 * parser into the entry-filter expression grammar in the default postings
 * scope without introducing a `FROM (SELECT …)` subquery boundary
 * (w31-routine/516):
 *
 * - native `SELECT *` keeps its 6 default columns while `WHERE` and `ORDER BY`
 *   still resolve every hidden postings column (`year`, `balance`, `weight`, …)
 *   — rustledger refuses `ORDER BY` over a column absent from an outer
 *   subquery's `SELECT` list;
 * - multi-item wildcards (`SELECT *, date`, `SELECT date, *`, `SELECT *,
 *   balance`) expand natively to 7 columns without synthesizing a 32-column
 *   inner subquery that exposes `id` to `idColumnError`;
 * - `balance`, `cost_label`, `other_accounts`, `accounts`, `quotedColumnError`,
 *   and window functions all see the postings entry-filter scope consistently
 *   for bare-EOF and with-clause forms alike.
 *
 * Trailing-`;`, `)`-terminated, already-parenthesized, quoted, expression
 * (`FROM year = 2026`, w23-routine/212), and non-fold names pass through
 * untouched, as does anything inside a string literal (same no-escape quote
 * rule as the other normalizers).
 *
 * Runs LAST in the shell-service pipeline (after the terminator), because a
 * trailing `;` is stripped first and then re-routed here onto `FROM (<col>)`.
 * An unterminated literal returns the query unchanged for the engine to
 * report.
 */
export function foldBqlColumnFrom(query: string): string {
  const chars = query.split("");
  let out = "";
  let quote: string | null = null;
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i] as string;
    if (quote !== null) {
      if (ch === quote) quote = null;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    const fromEnd = matchFromKeyword(chars, i);
    if (fromEnd === -1) {
      out += ch;
      i += 1;
      continue;
    }
    const span = matchFoldFrom(chars, fromEnd);
    if (span === undefined) {
      out += query.slice(i, fromEnd);
      i = fromEnd;
      continue;
    }
    out += `${query.slice(i, span.nameStart)}(${query.slice(span.nameStart, span.nameEnd)})`;
    i = span.nameEnd;
  }
  return quote === null ? out : query;
}

type FoldSpan = { nameStart: number; nameEnd: number };

/**
 * If a fold-column name or case-insensitive boolean/null literal follows the
 * `FROM` ending at `fromEnd` and needs parenthesizing into an entry-filter
 * expression, returns its `[nameStart, nameEnd)` span; returns `undefined`
 * when the name already folds (`;`- or `)`-terminated), is quoted, sigilled,
 * or parenthesized, starts an expression filter (`FROM year = 2026`,
 * `FROM TRUE AND year = 2026`), is neither a fold column nor a fold literal,
 * or is absent.
 */
function matchFoldFrom(chars: string[], fromEnd: number): FoldSpan | undefined {
  let j = fromEnd;
  while (j < chars.length && /\s/.test(chars[j] as string)) j += 1;
  const nameStart = j;
  while (j < chars.length && /[A-Za-z0-9_]/.test(chars[j] as string)) j += 1;
  if (j === nameStart) return undefined;
  if (/[0-9]/.test(chars[nameStart] as string)) return undefined;
  const name = chars.slice(nameStart, j).join("");
  if (!FOLD_COLUMNS.has(name) && !FOLD_LITERALS.has(name.toLowerCase())) {
    return undefined;
  }
  const nameEnd = j;
  while (j < chars.length && /\s/.test(chars[j] as string)) j += 1;
  if (j >= chars.length) return { nameStart, nameEnd };
  const next = chars[j] as string;
  if (next === ")") return undefined;
  if (next === ";") {
    let k = j + 1;
    while (k < chars.length && /\s/.test(chars[k] as string)) k += 1;
    // A trailing `;` already folds; a mid-query one means more query follows.
    if (k >= chars.length) return undefined;
  }
  // An operator or expression keyword right after the name makes it an entry
  // filter (`FROM year = 2026`), not a bare column name with a clause
  // (w23-routine/212).
  if (EXPRESSION_START.test(restOf(chars, j))) return undefined;
  return { nameStart, nameEnd };
}

const EXPRESSION_START =
  /^(?:[=!<>~+\-*/%]|(?:AND|OR|IN|IS|NOT|BETWEEN)(?![A-Za-z0-9_]))/i;

function restOf(chars: string[], from: number): string {
  return chars.slice(from, from + 16).join("");
}
