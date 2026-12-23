/**
 * Linear-time forms of the scans the BQL query guards share (w31-routine/379,
 * w31-routine/540).
 *
 * The guards read the query text before the engine runs it, inside the
 * rustledger worker pool. A regular expression that fails from many starting
 * offsets, each failure reading on to the end of the query, costs time that
 * grows with the square of the query's length: an unclosed literal full of
 * `\'` held a worker for minutes at the 262,144-byte cap. Each function here
 * runs in a single linear pass.
 */

/**
 * `query` with closed block comments written as `" "` and closed `'…'` / `"…"`
 * string literals written as `''` in one left-to-right pass (w31-routine/540).
 *
 * Follows BQL's own lexical rules (`bql-scan.ts`, `bql-tokens.ts`,
 * `beanquery 0.2.0`, `@rustledger/wasm`):
 * - String literals have no backslash escapes: the next matching quote closes
 *   the literal, so `'\'` is a valid 1-char literal and comment delimiters
 *   inside strings are literal text.
 * - Block comments are recognized only outside string literals, so quotes
 *   inside comments do not open strings.
 * - An unclosed string literal or unclosed block comment leaves the remainder
 *   of `query` untouched and stops the scan immediately (no later closing
 *   delimiter exists), keeping every input strictly O(n).
 * - When `keepOffsets` is true, each blanked span keeps its exact UTF-16
 *   length (`'   '` for strings, spaces for comments) so spans slice `query`
 *   without shifting offsets.
 */
export function blankCommentsAndStrings(
  query: string,
  keepOffsets = false,
): string {
  let out = "";
  let copied = 0;
  for (let at = 0; at < query.length; at += 1) {
    const ch = query[at];
    if (ch === "'" || ch === '"') {
      const close = query.indexOf(ch, at + 1);
      if (close === -1) break;
      out += `${query.slice(copied, at)}'${keepOffsets ? " ".repeat(close - at - 1) : ""}'`;
      copied = close + 1;
      at = close;
      continue;
    }
    if (ch === "/" && query[at + 1] === "*") {
      const close = query.indexOf("*/", at + 2);
      if (close === -1) break;
      out +=
        query.slice(copied, at) + " ".repeat(keepOffsets ? close + 2 - at : 1);
      copied = close + 2;
      at = close + 1;
    }
  }
  return copied === 0 ? query : out + query.slice(copied);
}

/**
 * `query` with closed `/* … *\/` block comments outside `'…'` / `"…"` string
 * literals replaced by `" "` in one linear pass, keeping string literals
 * intact for `tokenize` (so quoted aliases such as `AS "date"` remain visible
 * on raw unnormalized SQL). Shares the lexical rules of
 * {@link blankCommentsAndStrings}: no backslash escapes inside strings, and an
 * unclosed string literal or unclosed block comment leaves the remainder
 * untouched and stops the scan immediately. The cost column guard uses
 * "drop" to ignore an unclosed comment through EOF in its token stream.
 */
export function stripBlockComments(
  query: string,
  unclosedComment: "keep" | "drop" = "keep",
): string {
  if (!query.includes("/*")) return query;
  let out = "";
  let copied = 0;
  for (let at = 0; at < query.length; at += 1) {
    const ch = query[at];
    if (ch === "'" || ch === '"') {
      const close = query.indexOf(ch, at + 1);
      if (close === -1) break;
      at = close;
      continue;
    }
    if (ch === "/" && query[at + 1] === "*") {
      const close = query.indexOf("*/", at + 2);
      if (close === -1 && unclosedComment === "keep") break;
      out += `${query.slice(copied, at)} `;
      if (close === -1) return out;
      copied = close + 2;
      at = close + 1;
    }
  }
  return copied === 0 ? query : out + query.slice(copied);
}

/**
 * `query` with each double-quoted name in `columns` written bare, padded so
 * every offset keeps its place: stock and, since 0.25, the engine read
 * `"year"` as the column `year` (w6/m14), so a guard that types an operand
 * reads it as that column, not as a string. Names inside a string or a
 * comment are left as they are. One linear pass.
 */
export function withQuotedColumnsBare(
  query: string,
  columns: ReadonlySet<string>,
): string {
  if (!query.includes('"')) return query;
  const mask = blankCommentsAndStrings(query, true);
  let out = "";
  let copied = 0;
  for (let at = mask.indexOf("'"); at !== -1;) {
    const close = mask.indexOf("'", at + 1);
    if (close === -1) break;
    const name = query.slice(at + 1, close);
    if (query[at] === '"' && columns.has(name)) {
      out += `${query.slice(copied, at)} ${name} `;
      copied = close + 1;
    }
    at = mask.indexOf("'", close + 1);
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
 * (`string-concat-guard.ts`).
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
