/**
 * Linear-time forms of the scans the BQL query guards share (w31-routine/379).
 *
 * The guards read the query text before the engine runs it, inside the
 * rustledger worker pool. A regular expression that fails from many starting
 * offsets, each failure reading on to the end of the query, costs time that
 * grows with the square of the query's length: an unclosed literal full of
 * `\'` held a worker for minutes at the 262,144-byte cap. Each function here
 * gives exactly the answer of the expression it replaces, named in its
 * comment, in one pass.
 */

/** The characters JavaScript's `.` does not match without the `s` flag. */
function isLineTerminator(ch: string | undefined): boolean {
  return ch === "\n" || ch === "\r" || ch === "\u2028" || ch === "\u2029";
}

/**
 * `query` with each string literal written `''`, exactly as
 * `query.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''")` writes it.
 *
 * A backslash escapes the next character, except a line terminator. A
 * literal that never closes is left as written, and the scan goes on from
 * the character after its quote, as the expression's does. Each quote of the
 * same kind before the place where that literal's scan stopped was escaped
 * in it, so a scan from one stops at the same place and fails too: it is
 * skipped instead of read again.
 */
export function blankStringLiterals(
  query: string,
  keepOffsets = false,
): string {
  let out = "";
  let copied = 0;
  let singleFailsBefore = -1;
  let doubleFailsBefore = -1;
  for (let at = 0; at < query.length; at += 1) {
    const quote = query[at];
    if (quote !== "'" && quote !== '"') continue;
    if (at < (quote === "'" ? singleFailsBefore : doubleFailsBefore)) continue;
    let end = at + 1;
    let closed = false;
    while (end < query.length) {
      const ch = query[end];
      if (ch === quote) {
        closed = true;
        break;
      }
      if (ch === "\\") {
        if (end + 1 >= query.length || isLineTerminator(query[end + 1])) {
          break;
        }
        end += 2;
      } else {
        end += 1;
      }
    }
    if (!closed) {
      if (quote === "'") singleFailsBefore = end;
      else doubleFailsBefore = end;
      continue;
    }
    out += `${query.slice(copied, at)}'${keepOffsets ? " ".repeat(end - at - 1) : ""}'`;
    copied = end + 1;
    at = end;
  }
  return copied === 0 ? query : out + query.slice(copied);
}

/**
 * `query` with each block comment written as one space, exactly as
 * `query.replace(/\/\*[\s\S]*?\*\//g, " ")` writes it. When one `/*` has no
 * `*\/` after it, no later one has either.
 */
export function blankBlockComments(query: string, keepOffsets = false): string {
  let out = "";
  let copied = 0;
  for (;;) {
    const open = query.indexOf("/*", copied);
    if (open === -1) break;
    const close = query.indexOf("*/", open + 2);
    if (close === -1) break;
    out +=
      query.slice(copied, open) +
      " ".repeat(keepOffsets ? close + 2 - open : 1);
    copied = close + 2;
  }
  return copied === 0 ? query : out + query.slice(copied);
}

/**
 * Whether a match may start at `at`. `failedFrom` is the first offset of the
 * run of offsets just before `at` where none started (`at` when there is
 * none): an offset from `failedFrom` to `at - 1` was tried, or skipped
 * because it could not match. Answering false where a match could start
 * would lose it; answering true where none can only costs time.
 */
export type MayStart = (at: number, failedFrom: number) => boolean;

/**
 * The matches `text.matchAll(pattern)` finds, in order, trying `pattern`
 * only at the offsets `mayStart` allows. `pattern` must be global and must
 * not match the empty string.
 */
export function* matchesWhere(
  text: string,
  pattern: RegExp,
  mayStart: MayStart,
): Generator<RegExpExecArray> {
  const sticky = new RegExp(pattern.source, pattern.flags.replace("g", "y"));
  let failedFrom = 0;
  for (let at = 0; at < text.length;) {
    if (!mayStart(at, failedFrom)) {
      at += 1;
      continue;
    }
    sticky.lastIndex = at;
    const match = sticky.exec(text);
    if (match === null) {
      at += 1;
      continue;
    }
    yield match;
    at += match[0].length;
    failedFrom = at;
  }
}

const isDigit = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= "0" && ch <= "9";

/** Whether `\d{4}-\d{2}-\d{2}` matches at `at`. */
function dateAt(text: string, at: number): boolean {
  for (let i = 0; i < 10; i += 1) {
    const ch = text[at + i];
    if (i === 4 || i === 7 ? ch !== "-" : !isDigit(ch)) return false;
  }
  return true;
}

/**
 * {@link MayStart} for a guard pattern whose left operand reads
 * `''|\d{4}-\d{2}-\d{2}|[+-]?(?:\d+(?:\.\d+)?|\.\d+)|true|false|null|<name>`,
 * where what follows the operand depends only on where it ends
 * (`string-concat-guard.ts`, `date-arithmetic-guard.ts`).
 *
 * A digit or `.` right after a digit or sign can start only a number or a
 * date. Every number it starts ends where one from the offset before it
 * ends: that offset's digits run on through it, or its sign leads it. So
 * when the offset before it found no match, neither does it, unless a date
 * starts there, which the offset before it cannot read. Without this, a
 * long run of digits is read once from each of its digits.
 */
export function numberOperandMayStart(text: string): MayStart {
  return (at, failedFrom) => {
    if (failedFrom > at - 1) return true;
    const before = text[at - 1];
    if (!isDigit(before) && before !== "+" && before !== "-") return true;
    const ch = text[at];
    if (ch === ".") return false;
    return !isDigit(ch) || dateAt(text, at);
  };
}
