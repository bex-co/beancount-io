/**
 * Whitespace as Python reads it, for the ports of `bea`'s bundled
 * `fava.plugins` (w31-routine/320). Python's `str.isspace()` — what `\s` matches in a
 * `str` pattern and what `str.strip()` removes — differs from JavaScript's
 * `\s` and `String.prototype.trim()`: only Python counts U+001C–U+001F and
 * U+0085, and only JavaScript counts U+FEFF. A port that used JavaScript's
 * would accept a value `bea` refuses, and refuse one it accepts.
 */

/** Python 3.12's `str.isspace()` characters, as the items of a class. */
export const PYTHON_WHITESPACE = String.raw`\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;

const IS_WHITESPACE = new RegExp(`^[${PYTHON_WHITESPACE}]$`, "u");

/**
 * Python's `str.strip()` with no argument. A loop, not a regex: an anchored
 * `\s+$` retries every run of spaces in a long text. Every Python whitespace
 * character is one UTF-16 unit, so indexing by unit is exact.
 */
export function pythonStrip(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && IS_WHITESPACE.test(text[start])) start += 1;
  while (end > start && IS_WHITESPACE.test(text[end - 1])) end -= 1;
  return text.slice(start, end);
}
