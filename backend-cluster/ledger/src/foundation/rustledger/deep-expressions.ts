import { SKIPPED_LINE } from "./tag-lines";
import { withStockLines } from "./stock-lines";

/**
 * A number expression nested deeper than this service reads (w31-routine/293).
 *
 * Each `(`, and each sign before an operand, opens a level that stays open
 * until its operand is read: `((5))` and `--5` nest two deep, `-(-(5))` four.
 * rustledger 0.24.0's parser recurses once per `(` and overflows its stack at
 * about 1,200 of them on the main thread and 4,500 in a worker (`Maximum call
 * stack size exceeded`, `memory access out of bounds`), and the scans that
 * read a line as stock does used to recurse once per `(` and sign too. One
 * such line failed every read of the ledger it was in. Stock Beancount 3.2.3's
 * parser keeps every open level on its stack and runs out of it near 10,000
 * (`MemoryError: Parser ran out of memory`), when bean-check reads none of the
 * file.
 *
 * Past {@link MAX_EXPRESSION_DEPTH}, `stockSyntaxErrors` reports the
 * expression at its first token and `parseableFiles` hands the engine the
 * dated directive that holds it, or any other line, blank, so the rest of the
 * ledger loads. Below it, every scan reads the expression as stock does.
 * Strings, `;` comments and lines Beancount skips are left alone.
 */

/** The most levels of `(` and signs a number expression may hold open at once. */
export const MAX_EXPRESSION_DEPTH = 500;

/** A line long enough to hold an expression past the limit: the cheap test. */
const LONG_LINE_RE = withStockLines(
  new RegExp(String.raw`^[^\n]{${MAX_EXPRESSION_DEPTH + 1}}`, "mu"),
);

/**
 * A line Beancount skips, a string (one that never closes runs to the end,
 * so nothing after its quote is read), a `;` comment, or a run of the
 * characters a number expression is written with (captured).
 */
const RUN_OR_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`^${SKIPPED_LINE}|"(?:[^"\\]|\\.)*(?:"|$)|;[^\n]*|([-+*/()\d.,][-+*/() \t\d.,]*)`,
    "gmu",
  ),
);

/** A number as stock's lexer reads one, or one with no leading digit. */
const NUMBER = /(?:\d[\d,]*\d|\d)(?:\.\d*)?|\.\d+/y;

/** A number expression nested past {@link MAX_EXPRESSION_DEPTH}. */
export interface DeepExpression {
  /** Where its first token is in the source, and on its line (from 0). */
  offset: number;
  line: number;
  column: number;
}

/**
 * The offsets in `run` (from its start) of each number expression in it that
 * holds more than {@link MAX_EXPRESSION_DEPTH} levels open at once. An
 * operand where an operator goes, a `,` or a `.` alone starts the next one.
 */
function deepIn(run: string): number[] {
  const found: number[] = [];
  /** The signs open at each open level: the whole, then each `(`. */
  let signs = [0];
  let depth = 0;
  let start = -1;
  let operand = true;
  let reported = false;
  const startAt = (at: number) => {
    signs = [0];
    depth = 0;
    start = at;
    operand = true;
    reported = false;
  };
  const opened = () => {
    depth += 1;
    if (depth > MAX_EXPRESSION_DEPTH && !reported) {
      reported = true;
      found.push(start);
    }
  };
  const closed = () => {
    depth -= signs[signs.length - 1]!;
    signs[signs.length - 1] = 0;
    operand = false;
  };
  for (let at = 0; at < run.length;) {
    const char = run[at]!;
    if (char === " " || char === "\t") {
      at += 1;
      continue;
    }
    if (start < 0) start = at;
    NUMBER.lastIndex = at;
    const number = NUMBER.exec(run);
    if (number !== null) {
      if (!operand) startAt(at);
      at += number[0].length;
      closed();
    } else if (char === "(") {
      if (!operand) startAt(at);
      at += 1;
      signs.push(0);
      opened();
    } else if (char === "-" || char === "+") {
      at += 1;
      if (operand) {
        signs[signs.length - 1]! += 1;
        opened();
      } else {
        operand = true;
      }
    } else if (char === "*" || char === "/") {
      at += 1;
      operand = true;
    } else if (char === ")") {
      at += 1;
      if (signs.length > 1) depth -= signs.pop()! + 1;
      closed();
    } else {
      at += 1;
      startAt(-1);
    }
  }
  return found;
}

/**
 * Each number expression in `source` nested past {@link MAX_EXPRESSION_DEPTH},
 * in order, read without recursion. A source with no line that long is read
 * no further.
 */
export function deepExpressions(source: string): DeepExpression[] {
  if (!LONG_LINE_RE.test(source)) return [];
  const found: DeepExpression[] = [];
  let line = 0;
  let lineStart = 0;
  for (const match of source.matchAll(RUN_OR_TOKEN_RE)) {
    const run = match[1];
    if (run === undefined || run.length <= MAX_EXPRESSION_DEPTH) continue;
    for (const at of deepIn(run)) {
      const offset = match.index + at;
      for (
        let newline = source.indexOf("\n", lineStart);
        newline !== -1 && newline < offset;
        newline = source.indexOf("\n", lineStart)
      ) {
        line += 1;
        lineStart = newline + 1;
      }
      found.push({ offset, line, column: offset - lineStart });
    }
  }
  return found;
}

/** What the scan reports at a number expression nested past the limit. */
export const DEEP_EXPRESSION_MESSAGE = `Number expression nested more than ${MAX_EXPRESSION_DEPTH} levels deep`;
export const DEEP_EXPRESSION_HINT =
  "each ( and each sign before a number opens a level until the number is read; write the number the expression comes to. Until then the entry that holds it is dropped";
