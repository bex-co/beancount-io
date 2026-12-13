import { FOLD_COLUMNS, FOLD_LITERALS } from "./bql-from-fold";
import { matchFromKeyword } from "./bql-scan";

/**
 * Rescues inner bare-`FROM <name>` tables from the engine's column-first
 * `)` resolution (w23-routine/130).
 *
 * The engine resolves a FROM name by what terminates it: bare-EOF and
 * with-clause names resolve tables, while `;`-terminated names fold
 * columns (w23-routine/109, w23-routine/116) and `)`-terminated inner names resolve
 * column-first with no table fallback — real tables error with
 * `column '<table>' not found` and unknown names misdiagnose the same
 * way. Rewriting the inner form onto the working one: a bare `FROM <name>`
 * closed directly by `)` (modulo whitespace) gains an identity
 * `WHERE true`, so the engine takes its table path exactly as it does for
 * a with-clause name. `WHERE true` is a semantic no-op on both sides
 * (verified on stock beanquery 0.2.0 and the pinned engine).
 *
 * Deliberately narrow, because the rescue must not disturb the names the
 * `)` path already resolves correctly:
 *
 * - Fold columns and case-insensitive boolean/null literals (`TRUE`, `FALSE`,
 *   `NULL`, w31-routine/523) pass through: the engine's `)`-fold evaluates
 *   them natively as postings entry filters, whereas appending `WHERE true`
 *   forces a table lookup and fails with `table 'TRUE' does not exist`.
 * - Stock's `#` table spelling (`FROM #postings)`, `FROM #true)`) is rescued
 *   like the bare name (w31-routine/329): raw, the engine refuses it with a
 *   syntax error at the subquery's `(`. A `#` name is never a fold column or
 *   entry-filter literal.
 * - The dual `accounts` is rescued like any table: the owner chose
 *   table-first everywhere (w23-routine/124, 2026-10-30), so inner `FROM accounts)`
 *   agrees with the outer forms and with `bea`. This deliberately differs from
 *   released beanquery 0.2.0, which folds the unquoted name to postings.
 * - Quoted names pass through here: the unquote stage (which runs first
 *   and accepts `)` continuations) already routed them onto this path.
 * - Anything with a clause, anything inside a string literal, and
 *   non-identifier names pass through untouched (same no-escape quote
 *   rule as the other normalizers).
 *
 * Runs after the terminator (which owns the `;` forms) and before the
 * fold, so the fold's own generated `)`-inners are never examined. Like
 * the fold this one shifts offsets past the injection — unavoidable for
 * a rewrite, and the rescued query is what the engine runs. An
 * unterminated literal returns the query unchanged for the engine to
 * report.
 */
export function rescueInnerTableFrom(query: string): string {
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
    const nameEnd = matchInnerBareTable(chars, fromEnd);
    if (nameEnd === undefined) {
      out += query.slice(i, fromEnd);
      i = fromEnd;
      continue;
    }
    out += `${query.slice(i, nameEnd)} WHERE true`;
    i = nameEnd;
  }
  return quote === null ? out : query;
}

/**
 * If a rescuable bare table name follows the `FROM` ending at `fromEnd`,
 * the index just past the name; else undefined. Rescuable means a bare
 * identifier, optionally sigilled with stock's table `#` (`#postings`),
 * closed directly by `)` and neither a fold column nor a case-insensitive
 * boolean/null entry-filter literal (`true`/`false`/`null`, w31-routine/523),
 * which the native `)`-fold already evaluates correctly. A `#` name is always
 * a table, so it is rescued even when the rest spells a fold column or
 * literal: the engine then reports the unknown table instead of a syntax
 * error at the subquery's `(` (w31-routine/329).
 */
function matchInnerBareTable(
  chars: string[],
  fromEnd: number,
): number | undefined {
  let j = fromEnd;
  while (j < chars.length && /\s/.test(chars[j] as string)) j += 1;
  const sigilled = chars[j] === "#";
  if (sigilled) j += 1;
  const nameStart = j;
  while (j < chars.length && /[A-Za-z0-9_]/.test(chars[j] as string)) j += 1;
  if (j === nameStart) return undefined;
  if (/[0-9]/.test(chars[nameStart] as string)) return undefined;
  const name = chars.slice(nameStart, j).join("");
  if (
    !sigilled &&
    (FOLD_COLUMNS.has(name) || FOLD_LITERALS.has(name.toLowerCase()))
  ) {
    return undefined;
  }
  const nameEnd = j;
  while (j < chars.length && /\s/.test(chars[j] as string)) j += 1;
  if (chars[j] !== ")") return undefined;
  return nameEnd;
}
