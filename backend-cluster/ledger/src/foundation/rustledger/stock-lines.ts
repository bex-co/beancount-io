/**
 * Lines as Beancount's lexer ends them (w31/401).
 *
 * Beancount 3.2.3's lexer (`lexer.l`) ends a line at `\n` alone. A `;`
 * comment and a line it skips run to that `\n` over any other character, and
 * a `\r` elsewhere is a blank (`[ \t\r]+`, w31/347). The engine reads them so
 * too. A pattern with the `m` flag also starts and ends a line at `\r`,
 * U+2028 LINE SEPARATOR and U+2029 PARAGRAPH SEPARATOR, and its `.` stops at
 * each, so a scanner read a comment pasted with one as two lines, the second
 * live: `; note<U+2028>include "old.bean"` listed a file nothing loads, and a
 * write named for it went there with a success message; a commented
 * `option "booking_method" "AVERAGE"` refused every sale; a commented
 * `option "documents"` root was reported missing. U+0085 NEXT LINE ends a
 * line for neither.
 *
 * Every line scanner that stands in for stock's parser takes its pattern
 * through {@link withStockLines}, so each one splits lines this one way; a
 * pattern written with the `m` flag alone is refused by
 * `stock-lines.test.ts`.
 */

/** A line's start: the text's, or right after a `\n`. */
const LINE_START = String.raw`(?<![^\n])`;
/**
 * A line's end: the text's, or right before a `\n` or a `\r`, where the `m`
 * flag ended one too: a CRLF line's `\r`, or one stock reads as a blank.
 */
const LINE_END = String.raw`(?![^\r\n])`;
/** What `.` matched on a line: any character but a `\n` or a `\r`. */
const ON_LINE = String.raw`[^\r\n]`;

/**
 * `pattern`, written with the `m` flag, read on stock's lines instead: `^`
 * matches only at the text's start or after a `\n`, `$` only before a `\n`,
 * a `\r` or the text's end, and `.` matches U+2028 and U+2029 too. Its
 * character classes and escapes are kept as written. Each anchor looks at one
 * character, as the flag's did, so a scan costs what it did.
 */
export function withStockLines(pattern: RegExp): RegExp {
  const { source, flags } = pattern;
  if (flags.includes("v")) {
    throw new Error(
      `withStockLines reads no nested class: /${source}/${flags}`,
    );
  }
  let written = "";
  let at = 0;
  while (at < source.length) {
    const char = source[at]!;
    if (char === "\\") {
      written += source.slice(at, at + 2);
      at += 2;
    } else if (char === "[") {
      let end = at + 1;
      while (end < source.length && source[end] !== "]") {
        end += source[end] === "\\" ? 2 : 1;
      }
      written += source.slice(at, end + 1);
      at = end + 1;
    } else {
      written +=
        char === "^"
          ? LINE_START
          : char === "$"
            ? LINE_END
            : char === "." && !flags.includes("s")
              ? ON_LINE
              : char;
      at += 1;
    }
  }
  return new RegExp(written, flags.replace("m", ""));
}
