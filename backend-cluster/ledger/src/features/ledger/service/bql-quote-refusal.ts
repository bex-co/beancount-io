import { bqlQuoteAndCommentSpans } from "./bql-scan";
import { stripBqlStatementTerminator } from "./bql-terminator";

export function bqlQuoteRefusal(query: string): string | undefined {
  for (const { token, start, end } of bqlQuoteAndCommentSpans(query)) {
    if (token === "/*") continue;
    const straight = token === "'" || token === '"';
    if (straight && end !== -1) continue;

    // The terminator normalizer also blanks supported trailing line comments.
    // Check their quote-like punctuation only when it looks like an error.
    if (
      query.includes(";") &&
      stripBqlStatementTerminator(query)[start] !== token
    ) {
      return undefined;
    }

    const code = token
      .charCodeAt(0)
      .toString(16)
      .toUpperCase()
      .padStart(4, "0");
    const byte = Buffer.byteLength(query.slice(0, start));
    return straight
      ? `BQL string has no closing quote (U+${code}) at byte ${byte}.`
      : `BQL uses a typographic quote (U+${code}) at byte ${byte}. Use straight quotes.`;
  }
  return undefined;
}
