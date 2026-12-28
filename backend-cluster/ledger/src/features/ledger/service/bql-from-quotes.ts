/**
 * Unquotes BQL `FROM "<table>"` names before the query reaches the engine.
 *
 * Rustledger's parser silently ignores a quoted FROM name and runs the query
 * in default postings scope — `FROM "entries"` counts postings, and even
 * `FROM "nosuchtable"` returns postings rows instead of erroring — while the
 * same name unquoted resolves through the table path (w23-routine/115). Rewriting the
 * quotes away routes quoted names through exactly that path, so quoted and
 * unquoted agree table for table, error for error.
 *
 * This is a normalizer, not a parser fork: the two quote characters are
 * replaced with spaces (not deleted) so byte offsets in the engine's error
 * messages stay aligned with the user's text, the same trade the other
 * strippers make. Deliberately narrow, because rewriting identifiers is where
 * a normalizer could invent meaning:
 *
 * - Only `SELECT` statements are rewritten (w31-routine/517): in BQL's grammar
 *   `SELECT` is the only statement whose `FROM` accepts a table name, while
 *   `BALANCES`, `JOURNAL`, and `PRINT` only accept entry-filter expressions or
 *   scope windows after `FROM`, where `"<ident>"` is a string literal (e.g.
 *   `BALANCES FROM "NETFLIX" = payee`) or a quoted column for
 *   `quotedColumnError` to handle.
 * - Only a `"` immediately after `FROM` + whitespace is touched, and only
 *   when the quoted text is a valid bare identifier (`[A-Za-z_][A-Za-z0-9_]*`)
 *   followed by a table-position continuation (end, whitespace, `;`, `,`,
 *   `)` — the paren covers inner `FROM "<table>")`, which the engine would
 *   otherwise run in default postings scope (w23-routine/130)) and NOT
 *   followed (after whitespace/comments) by an expression operator (`=`, `!=`,
 *   `<`, `>`, `~`, `+`, `-`, `*`, `/`, `%`, `[`, `AND`, `OR`, `IN`, `IS`,
 *   `NOT`, `BETWEEN`, w31-routine/524): `SELECT … FROM "<ident>" <op> …` is
 *   an entry-filter expression, not a table name, so leaving it quoted lets
 *   `quotedColumnError` refuse quoted columns (`"payee"`, `"year"`, `"flag"`)
 *   and prevents string literals (`"NETFLIX"`) from becoming bogus column
 *   names. Anything else is left for the engine — unquoting `"entries x"` into
 *   `FROM entries x` would silently re-scope to `entries`, worse than today.
 * - Quoted boolean/null literal spellings (`FROM "true"`, `FROM "FALSE"`,
 *   `FROM "null"`, w31-routine/523) and quoted `FOLD_COLUMNS` names
 *   in any case (`FROM "payee"`, `FROM "DATE"`, `FROM "year"`,
 *   w31-routine/526, w6/m14) are
 *   rewritten to `#`-sigilled table names (`FROM #true `, `FROM #payee `)
 *   instead of bare words, so later entry-filter stages
 *   (`rescueInnerTableFrom` and `foldBqlColumnFrom`) keep them on the table
 *   lookup path (`table '#true'` / `table '#payee' does not exist`) instead of
 *   turning a non-existent quoted table name into a postings entry filter.
 * - Single-quoted names (`FROM 'entries'`) are left alone: those are string
 *   literals, not quoted identifiers, and re-scoping them is stock's error to
 *   define, not ours.
 * - `FROM` inside a string literal is skipped (same no-escape quote rule as
 *   the other normalizers), and an unterminated quote ends the scan with the
 *   query unchanged from that point — the engine still reports it.
 */
import { FOLD_COLUMNS, FOLD_LITERALS } from "./bql-from-fold";
import { matchFromKeyword, startsFromExpression } from "./bql-scan";
export function unquoteBqlFromTables(query: string): string {
  if (!startsWithSelect(query)) return query;
  const out = query.split("");
  // `null` = outside a literal; otherwise the quote character that opened it.
  let quote: string | null = null;
  let i = 0;
  while (i < out.length) {
    const ch = out[i] as string;
    if (quote !== null) {
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      i += 1;
      continue;
    }
    const fromEnd = matchFromKeyword(out, i);
    if (fromEnd === -1) {
      i += 1;
      continue;
    }
    const rewrite = matchQuotedFromName(out, fromEnd);
    if (rewrite === undefined) {
      i = fromEnd;
      continue;
    }
    out[rewrite.openQuote] = rewrite.sigil
      ? rewrite.openQuote === fromEnd
        ? " #"
        : "#"
      : " ";
    out[rewrite.end - 1] = " ";
    i = rewrite.end;
  }
  return quote === null ? out.join("") : query;
}

/**
 * Whether `query` starts with a `SELECT` statement after leading whitespace
 * and block comments. An unclosed leading comment returns `false`.
 */
function startsWithSelect(query: string): boolean {
  let i = 0;
  while (i < query.length) {
    if (/\s/.test(query[i] as string)) {
      i += 1;
      continue;
    }
    if (query[i] === "/" && query[i + 1] === "*") {
      const close = query.indexOf("*/", i + 2);
      if (close === -1) return false;
      i = close + 2;
      continue;
    }
    break;
  }
  if (query.slice(i, i + 6).toUpperCase() !== "SELECT") return false;
  const next = i + 6 < query.length ? (query[i + 6] as string) : "";
  return next === "" || !/[A-Za-z0-9_]/.test(next);
}

/**
 * If whitespace then a `"<identifier>"` table name follows the `FROM` ending
 * at `fromEnd`, the quote span to blank; else undefined. Returns undefined —
 * leaving the query untouched — for single-quoted names, non-identifier
 * quoted text, unterminated quotes, quotes followed by identifier text, and
 * quoted operands starting an entry-filter expression (`FROM "payee" = payee`,
 * `FROM "NETFLIX" = payee`, w31-routine/524).
 */
function matchQuotedFromName(
  chars: string[],
  fromEnd: number,
): { openQuote: number; end: number; sigil: boolean } | undefined {
  let j = fromEnd;
  while (j < chars.length && /\s/.test(chars[j] as string)) j += 1;
  if (chars[j] !== '"') return undefined;
  const openQuote = j;
  j += 1;
  const nameStart = j;
  while (j < chars.length && chars[j] !== '"') j += 1;
  if (j >= chars.length) return undefined;
  const name = chars.slice(nameStart, j).join("");
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return undefined;
  const end = j + 1;
  const after = end < chars.length ? (chars[end] as string) : "";
  if (after !== "" && !/[\s;,)]/.test(after)) return undefined;
  if (startsFromExpression(chars, end)) return undefined;
  return {
    openQuote,
    end,
    // Any case: since 0.25 the engine folds `PAYEE` to the column (w6/m14).
    sigil:
      FOLD_LITERALS.has(name.toLowerCase()) ||
      FOLD_COLUMNS.has(name.toLowerCase()),
  };
}
