/**
 * Lines as Beancount's lexer ends them (w31-routine/401, w31-routine/402).
 *
 * Beancount 3.2.3's lexer (`lexer.l`) ends a line at `\n` alone. A `;`
 * comment and a line it skips run to that `\n` over any other character, and
 * a `\r` elsewhere is a blank (`[ \t\r]+`, w31-routine/347). The engine reads them so
 * too. A pattern with the `m` flag also starts and ends a line at `\r`,
 * U+2028 LINE SEPARATOR and U+2029 PARAGRAPH SEPARATOR, and its `.` stops at
 * each, so a scanner read a comment pasted with one as two lines, the second
 * live: `; note<U+2028>include "old.bean"` listed a file nothing loads, and a
 * write named for it went there with a success message; a commented
 * `option "booking_method" "AVERAGE"` refused every sale; a commented
 * `option "documents"` root was reported missing. U+0085 NEXT LINE ends a
 * line for neither.
 *
 * A pattern without the flag reads one line already split at `\n`, but its
 * `.` still stops at U+2028 and U+2029, so a line whose trailing comment held
 * one matched no `(?:;.*)?$`: `option "name_assets" "Activos" ; note<U+2028>`
 * left the options read as `Assets`, and a `closing: "yes"` so commented was
 * no closing posting to `check_closing`, whose balance failure went unheard
 * (w31-routine/402).
 *
 * Its `.` stopped at a lone `\r` as well, one with more of its line after
 * it, which stock reads as a blank, or as one more character of a comment:
 * `option "name_assets" "Activos" ; a<CR>b` left the options read as
 * `Assets` too, and a commented `inferred_tolerance_default` so written was
 * no tolerance (w31-routine/403). A `\r` that ends its line, before a `\n` or at the
 * text's end, as a CRLF line split at `\n` keeps it, is still no `.`.
 *
 * Every pattern that reads ledger text, or an engine message quoting it,
 * takes its pattern through {@link withStockLines} when it has the `m` flag
 * or a `.`, so each one reads a line this one way; `stock-lines.test.ts`
 * refuses one that does not.
 */

/** A line's start: the text's, or right after a `\n`. */
const LINE_START = String.raw`(?<![^\n])`;
/**
 * A line's end: the text's, or right before a `\n` or a `\r`, where the `m`
 * flag ended one too: a CRLF line's `\r`, or one stock reads as a blank.
 */
const LINE_END = String.raw`(?![^\r\n])`;
/**
 * What `.` matches on a line: any character but a `\n`, or a `\r` that ends
 * its line, before a `\n` or at the text's end. The two alternatives start
 * with different characters, so a run of them backtracks no more than `.`'s.
 */
const ON_LINE = String.raw`(?:[^\r\n]|\r(?=[^\n]))`;

/**
 * `pattern` read on stock's lines: its `.` matches U+2028, U+2029 and a
 * lone `\r` too, and, with the `m` flag, `^` matches only at the text's
 * start or after a `\n` and `$` only before a `\n`, a `\r` or the text's
 * end. Without the flag its anchors keep reading the text's ends. Its
 * character classes and escapes are kept as written. Each anchor looks at
 * one character, as the flag's did, so a scan costs what it did.
 */
export function withStockLines(pattern: RegExp): RegExp {
  const { source, flags } = pattern;
  if (flags.includes("v")) {
    throw new Error(
      `withStockLines reads no nested class: /${source}/${flags}`,
    );
  }
  const lines = flags.includes("m");
  const dots = !flags.includes("s");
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
        lines && char === "^"
          ? LINE_START
          : lines && char === "$"
            ? LINE_END
            : dots && char === "."
              ? ON_LINE
              : char;
      at += 1;
    }
  }
  return new RegExp(written, flags.replace("m", ""));
}
