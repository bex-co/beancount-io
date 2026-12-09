import { bqlQuoteAndCommentSpans } from "./bql-scan";

/**
 * Neutralizes BQL block comments before the query reaches the engine.
 *
 * The upstream BQL grammar declares `/* … *\/` block comments and Python
 * beanquery accepts them anywhere outside a string literal, but rustledger's
 * parser only skips plain whitespace — so an annotated query that runs in
 * beanquery fails with `syntax error at position 0: found '/' expected
 * identifier` on every one of our surfaces (dashboard, REST, GraphQL, MCP).
 *
 * This is a normalizer, not a parser fork: each comment character is replaced
 * with a space and newlines are kept, so byte offsets and line numbers in the
 * engine's error messages still point at the user's original text.
 *
 * Deliberately NOT handled, because the Python oracle rejects them too:
 * `--`, `#` and `;` line comments. And deliberately left to fail: an
 * unterminated `/*` is returned unchanged so the engine still reports it, and a
 * comment-only query normalizes to whitespace, which the engine still rejects.
 */
export function stripBqlBlockComments(query: string): string {
  if (!query.includes("/*")) return query;

  // UTF-16 units, not code points: replacing each unit with a space keeps the
  // string length identical so engine error offsets stay aligned. Both halves
  // of a surrogate pair inside a comment are replaced together.
  const out = query.split("");
  for (const { token, start, end } of bqlQuoteAndCommentSpans(query)) {
    if (end === -1) return query;
    if (token !== "/*") continue;
    for (let i = start; i < end; i += 1) {
      if (out[i] !== "\n") out[i] = " ";
    }
  }
  return out.join("");
}
