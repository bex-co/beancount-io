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

const FROM_EXPRESSION_START =
  /^(?:[=!<>~+\-*/%[]|(?:AND|OR|IN|IS|NOT|BETWEEN)(?![A-Za-z0-9_$]))/i;

/**
 * Whether an entry-filter expression operator or keyword (`=`, `!=`, `<`, `>`,
 * `~`, `+`, `-`, `*`, `/`, `%`, `[`, or whole-word `AND`/`OR`/`IN`/`IS`/`NOT`/
 * `BETWEEN`) begins at `at` after any whitespace and block comments.
 */
export function startsFromExpression(chars: string[], at: number): boolean {
  let k = at;
  while (k < chars.length) {
    if (/\s/.test(chars[k] as string)) {
      k += 1;
      continue;
    }
    if (chars[k] === "/" && chars[k + 1] === "*") {
      k += 2;
      while (
        k + 1 < chars.length &&
        !(chars[k] === "*" && chars[k + 1] === "/")
      ) {
        k += 1;
      }
      k = k + 1 < chars.length ? k + 2 : chars.length;
      continue;
    }
    break;
  }
  if (k >= chars.length) return false;
  return FROM_EXPRESSION_START.test(chars.slice(k, k + 16).join(""));
}
