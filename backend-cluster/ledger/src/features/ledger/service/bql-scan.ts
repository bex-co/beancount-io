/**
 * Shared scanners for the BQL text normalizers.
 *
 * Every normalizer walks the query with the same two rules — string literals
 * have no escape sequences (the next matching quote always ends the literal),
 * and clause keywords match whole-word, case-insensitively — so the matchers
 * live here instead of drifting apart in each module.
 */

/** Half-open quote and block comment spans. An unclosed span ends at -1. */
export function* bqlQuoteAndCommentSpans(query: string) {
  const pattern = /\/\*|['"‘’“”‚„«»]/g;
  for (let match = pattern.exec(query); match; match = pattern.exec(query)) {
    const token = match[0];
    const start = match.index;
    let end = start + token.length;
    if (token === "/*" || token === "'" || token === '"') {
      const closing = token === "/*" ? "*/" : token;
      const close = query.indexOf(closing, end);
      end = close < 0 ? -1 : close + closing.length;
    }
    yield { token, start, end };
    if (end < 0) return;
    pattern.lastIndex = end;
  }
}

/** If `FROM` (any case) starts at `i` as a whole word, the index just past it; else -1. */
export function matchFromKeyword(chars: string[], i: number): number {
  const prev = i > 0 ? (chars[i - 1] as string) : "";
  if (prev !== "" && /[A-Za-z0-9_]/.test(prev)) return -1;
  const word = chars
    .slice(i, i + 4)
    .join("")
    .toUpperCase();
  if (word !== "FROM") return -1;
  const next = i + 4 < chars.length ? (chars[i + 4] as string) : "";
  if (next !== "" && /[A-Za-z0-9_]/.test(next)) return -1;
  return i + 4;
}

/** If `SELECT` (any case) starts at `i` as a whole word, the index just past it; else -1. */
export function matchSelectKeyword(chars: string[], i: number): number {
  const prev = i > 0 ? (chars[i - 1] as string) : "";
  if (prev !== "" && /[A-Za-z0-9_]/.test(prev)) return -1;
  const word = chars
    .slice(i, i + 6)
    .join("")
    .toUpperCase();
  if (word !== "SELECT") return -1;
  const next = i + 6 < chars.length ? (chars[i + 6] as string) : "";
  if (next !== "" && /[A-Za-z0-9_]/.test(next)) return -1;
  return i + 6;
}
