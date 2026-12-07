/**
 * Beancount skips a whole line that starts with `*`, `#`, `:`, `!`, `&`, `?`
 * or `%` (an org-mode heading or another non-directive), and a `"` on it opens
 * no string. The ledger service applies the same rule before the engine
 * parses (`isSkippedLine` in
 * `backend-cluster/ledger/src/foundation/rustledger/parseable-files.ts`,
 * w21/654); packages share no code, so it is restated here. Every line scanner
 * over ledger text reads it the same way (w31-routine/099).
 *
 * Stock's lexer reads `#` and a tag character (a letter, a digit or one of
 * `-_/.`) as a tag, not as a line it skips: on `#NOTE bought a 27" monitor` a
 * `"` opens a string that runs to the next `"` in the file, and after
 * `#review` a dated directive is read (w31-routine/269). So a tag line is read here.
 */
const SKIPPED_LINE_START = /^(?:[*:!&?%]|#(?![A-Za-z0-9_/.-]))/u;

/**
 * Whether Beancount skips `line` whole. Only meaningful for a line that starts
 * outside a string: inside one, the first character is the string's content.
 * The character after the first decides a `#` line, so pass at least two.
 */
export function isSkippedLine(line: string): boolean {
  return SKIPPED_LINE_START.test(line);
}
