import type { QueryResult } from "@rustledger/wasm";
import { blankCommentsAndStrings } from "./bql-guard-scans";
import { type Token, tokenize } from "./bql-tokens";

/**
 * Out-of-range integer literals and constant integer overflow (w23-routine/133),
 * plus decimal literals past the engine's precision (w23-routine/160).
 *
 * rustledger 0.24.0 computes in Decimal (max
 * 79228162514264337593543950335) with two silent edges: literals past
 * the max misreport as `syntax error at position 0` (or `found '='`
 * in predicates), and constant arithmetic overflowing the max — even
 * transiently (`MAX + 5 - 5`, verified live: checked arithmetic
 * short-circuits) — yields NULL with no error, while stock beanquery
 * computes every cell exactly. Both refuse here before the query runs,
 * with the range instead of a position-0 riddle.
 *
 * Four rules, all syntactic and abstaining on doubt:
 *
 * - A `LIMIT <n>` numeral at or past 2^32 refuses. The engine parses
 *   LIMIT as i64 (past i64::MAX the numeral token-rejects) and
 *   silently keeps only the low 32 bits below that — LIMIT 2^32
 *   answers zero rows — while stock answers all rows for every
 *   LIMIT. The int-literals pipeline stage caps these before the
 *   engine, so this fires only for unpipelined callers.
 * - A bare integer or decimal literal whose magnitude exceeds
 *   Decimal::MAX refuses.
 * - A decimal literal the engine cannot hold exactly refuses
 *   (w23-routine/160): the mantissa (point removed, leading zeros stripped,
 *   then trailing zeros stripped — the engine normalizes scale
 *   before the boundary bites, verified live) exceeding Decimal::MAX
 *   silently half-up rounds, as does a nonzero fraction past 28
 *   places (rust_decimal's max scale zeroes it). Stock renders every
 *   such literal exactly. The rule is mantissa-vs-MAX, not digit
 *   count: a 29-digit mantissa below MAX stays exact.
 * - A `+`/`-`/`*` expression or subexpression over pure integer literals
 *   that BigInt-evaluates past ±Decimal::MAX at any intermediate refuses,
 *   respecting grouping, standard precedence, and left-associativity
 *   (w31-routine/616: including constant subexpressions inside compound
 *   expressions like `number + 1000000000000000 * 1000000000000000` and
 *   `BETWEEN` bounds). Operations touching `/`, `%`, decimals, columns,
 *   strings, or calls produce opaque values so non-constant overflow and
 *   unprobed division/decimal shapes still abstain, and malformed operator
 *   shapes abstain so the engine reports syntax errors; bare `YYYY-MM-DD`
 *   dates scan as runs but always evaluate in range, so they can never fire.
 *
 * Dot-led/dot-trailing decimals (`.5`, `5.`) abstain: the engine
 * syntax-errors those loudly already (its message is w23-routine/162's).
 * Non-constant overflow (columns, aggregates) stays silent-NULL with
 * no engine signal to catch — that half is upstream-only and tracked
 * separately. Remove once the engine reports range and overflow; the
 * live check in `scripts/verify-rustledger.ts` shows when.
 */
const DECIMAL_MAX = "79228162514264337593543950335";
const MAX_INTEGER = BigInt(DECIMAL_MAX);
const U32 = "4294967296";
/** rust_decimal holds at most 28 places past the point. */
const MAX_SCALE = 28;
const LIMIT_NUMERAL = /\blimit\s+(\d+)(?![\w.])/gi;
const INT_LITERAL = /(?<![\w.$])\d+(?![\w.$])/g;
const DECIMAL_LITERAL = /(?<![\w.$])\d+\.\d+(?![\w.$])/g;
export function integerOverflowError(query: string): QueryResult | undefined {
  // Ignore numbers in strings and comments. Keep the offsets to quote the
  // original expression even when text was masked before or within it.
  const unquoted = blankCommentsAndStrings(query, true);
  for (const m of unquoted.matchAll(LIMIT_NUMERAL)) {
    const digits = m[1] as string;
    if (magnitudeAtLeast(digits, U32)) {
      return limitError(digits);
    }
  }
  for (const m of unquoted.matchAll(INT_LITERAL)) {
    const digits = m[0];
    if (magnitudeExceedsMax(digits)) {
      return rangeError(`integer literal ${digits} exceeds the maximum`);
    }
  }
  for (const m of unquoted.matchAll(DECIMAL_LITERAL)) {
    const [intPart, fracPart] = (m[0] as string).split(".") as [string, string];
    if (
      magnitudeExceedsMax(intPart) ||
      (stripZeros(intPart) === DECIMAL_MAX && /[1-9]/.test(fracPart))
    ) {
      return rangeError(`decimal literal ${m[0]} exceeds the maximum`);
    }
    // w23-routine/160: in-range but unholdable — the mantissa rounds or the
    // fraction runs past the 28-place scale, both silently.
    if (
      magnitudeExceedsMax(stripTrailingZeros(stripZeros(intPart + fracPart))) ||
      stripTrailingZeros(fracPart).length > MAX_SCALE
    ) {
      return precisionError(m[0] as string);
    }
  }
  const span = overflowingExpression(tokenize(unquoted));
  return (
    span &&
    rangeError(
      `integer arithmetic ${query.slice(span.start, span.end)} overflows the maximum`,
    )
  );
}

function rangeError(detail: string): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `Integer ${detail} 79228162514264337593543950335: this query engine would misreport it or silently answer NULL. Reduce the magnitude or split the computation.`,
        code: null,
        phase: "query",
        hint: "Reduce the literal or split the arithmetic so every intermediate fits Decimal::MAX.",
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}

function precisionError(literal: string): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `Decimal literal ${literal} is past this query engine's decimal precision: it would silently round to fit, while stock renders it exactly. Use fewer significant digits or split the computation.`,
        code: null,
        phase: "query",
        hint: "Rewrite the literal with fewer significant digits so the engine holds it exactly.",
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}

function limitError(digits: string): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `LIMIT ${digits} is past this query engine's 32-bit page: it silently keeps only the low 32 bits through 9223372036854775807, then rejects larger numerals as a syntax error, while stock answers all rows for every LIMIT. Reduce the LIMIT below 4294967296 or drop it.`,
        code: null,
        phase: "query",
        hint: "Use a LIMIT below 4294967296 — the query path caps larger LIMITs automatically.",
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}

/** Whether a digit string's magnitude is at least the bound's. */
function magnitudeAtLeast(digits: string, bound: string): boolean {
  const norm = stripZeros(digits);
  if (norm.length !== bound.length) return norm.length > bound.length;
  return norm >= bound;
}

/** Whether a digit string's magnitude exceeds Decimal::MAX. */
function magnitudeExceedsMax(digits: string): boolean {
  const norm = stripZeros(digits);
  if (norm.length !== DECIMAL_MAX.length)
    return norm.length > DECIMAL_MAX.length;
  return norm > DECIMAL_MAX;
}

function stripZeros(digits: string): string {
  return digits.replace(/^0+(?=\d)/, "");
}

/** Drop insignificant trailing zeros (`503350` → `50335`). */
function stripTrailingZeros(digits: string): string {
  // Read back from the end: `/0+$/` reads on to the end from each zero of a
  // run that does not end the numeral (w31-routine/379).
  let end = digits.length;
  while (end > 0 && digits[end - 1] === "0") end -= 1;
  return digits.slice(0, end);
}

type Span = Pick<Token, "start" | "end">;

type ExprValue =
  | { kind: "int"; value: bigint; start: number; end: number }
  | { kind: "overflow"; start: number; end: number }
  | { kind: "opaque"; overflow?: Span };

type GroupToken =
  | { group: "expr"; value: ExprValue; start: number; end: number }
  | { group: "call"; start: number; end: number };

type RunToken = Token | GroupToken;

type Group = {
  open: Token;
  outer: RunToken[];
  operand: boolean;
  call: boolean;
};

type Cursor = { index: number };

const EXPR_BOUNDARY = new Set([
  "select",
  "distinct",
  "all",
  "as",
  "from",
  "where",
  "having",
  "group",
  "order",
  "pivot",
  "by",
  "limit",
  "asc",
  "desc",
  "and",
  "or",
  "not",
  "in",
  "is",
  "between",
  "matches",
  ",",
  ";",
  "=",
  "<",
  ">",
  "!",
  "~",
]);

function overflowSpan(value: ExprValue | undefined): Span | undefined {
  if (!value) return undefined;
  if (value.kind === "overflow") return { start: value.start, end: value.end };
  if (value.kind === "opaque") return value.overflow;
  return undefined;
}

function wrapGroupedValue(
  value: ExprValue,
  start: number,
  end: number,
): ExprValue {
  if (value.kind === "int")
    return { kind: "int", value: value.value, start, end };
  if (value.kind === "overflow") return { kind: "overflow", start, end };
  return value;
}

/** Scan each level once. A grouped value takes the place of one operand. */
function overflowingExpression(tokens: Token[] | undefined): Span | undefined {
  if (!tokens) return undefined;
  const groups: Group[] = [];
  let run: RunToken[] = [];
  for (const token of tokens) {
    if (token.kind === "space") continue;
    if (token.text === "(") {
      const previous = run.at(-1);
      const followsName =
        previous !== undefined &&
        "kind" in previous &&
        previous.kind === "word";
      groups.push({
        open: token,
        outer: run,
        operand: !followsName,
        call: followsName,
      });
      run = [];
    } else if (token.text === ")") {
      const group = groups.pop();
      if (!group) return undefined;
      const result = evaluateRun(run);
      if (group.operand) {
        if (result === undefined) {
          // Empty or malformed grouping parens: leave an unparseable token so
          // the enclosing run abstains and lets the engine report syntax.
          group.outer.push(group.open);
        } else {
          group.outer.push({
            group: "expr",
            value: wrapGroupedValue(result, group.open.start, token.end),
            start: group.open.start,
            end: token.end,
          });
        }
      } else {
        const span = overflowSpan(result);
        if (span) return span;
        // A call, subquery, or boundary-containing group is an opaque operand.
        group.outer.push(
          group.call
            ? { group: "call", start: group.open.start, end: token.end }
            : {
                group: "expr",
                value: { kind: "opaque" },
                start: group.open.start,
                end: token.end,
              },
        );
      }
      run = group.outer;
    } else if (EXPR_BOUNDARY.has(token.text.toLowerCase())) {
      const span = overflowSpan(evaluateRun(run));
      if (span) return span;
      const group = groups.at(-1);
      if (group) group.operand = false;
      run = [];
    } else {
      run.push(token);
    }
  }
  return groups.length === 0 ? overflowSpan(evaluateRun(run)) : undefined;
}

/**
 * Parse and evaluate one expression run respecting standard precedence
 * (unary `+`/`-` > `*`/`/`/`%` > `+`/`-`) and left-associativity.
 *
 * Returns `undefined` for an empty or syntactically malformed run so the
 * engine reports syntax errors itself. Pure integer `+`/`-`/`*` runs return
 * `int` or `overflow`; compound runs containing columns, calls, decimals,
 * strings, `/`, or `%` return `opaque` carrying the first overflowing
 * constant integer subexpression, if any.
 */
function evaluateRun(run: RunToken[]): ExprValue | undefined {
  if (run.length === 0) return undefined;
  const cursor: Cursor = { index: 0 };
  const result = readAdditive(run, cursor);
  return cursor.index === run.length ? result : undefined;
}

function readAdditive(run: RunToken[], cursor: Cursor): ExprValue | undefined {
  let acc = readMultiplicative(run, cursor);
  if (!acc) return undefined;
  while (cursor.index < run.length) {
    const op = tokenText(run[cursor.index]);
    if (op !== "+" && op !== "-") break;
    cursor.index += 1;
    const rhs = readMultiplicative(run, cursor);
    if (!rhs) return undefined;
    acc = combineBinary(acc, op, rhs);
  }
  return acc;
}

function readMultiplicative(
  run: RunToken[],
  cursor: Cursor,
): ExprValue | undefined {
  let term = readUnary(run, cursor);
  if (!term) return undefined;
  while (cursor.index < run.length) {
    const op = tokenText(run[cursor.index]);
    if (op !== "*" && op !== "/" && op !== "%") break;
    cursor.index += 1;
    const rhs = readUnary(run, cursor);
    if (!rhs) return undefined;
    term = combineBinary(term, op, rhs);
  }
  return term;
}

function readUnary(run: RunToken[], cursor: Cursor): ExprValue | undefined {
  let sign = BigInt(1);
  let signStart: number | undefined;
  while (cursor.index < run.length) {
    const token = run[cursor.index] as RunToken;
    const text = tokenText(token);
    if (text !== "+" && text !== "-") break;
    if (signStart === undefined) signStart = token.start;
    if (text === "-") sign = -sign;
    cursor.index += 1;
  }
  const operand = readPrimary(run, cursor);
  if (!operand) return undefined;
  if (signStart === undefined) return operand;
  if (operand.kind === "int") {
    return {
      kind: "int",
      value: sign * operand.value,
      start: signStart,
      end: operand.end,
    };
  }
  if (operand.kind === "overflow") {
    return { kind: "overflow", start: signStart, end: operand.end };
  }
  return operand;
}

function readPrimary(run: RunToken[], cursor: Cursor): ExprValue | undefined {
  const token = run[cursor.index];
  if (!token) return undefined;
  if ("group" in token) {
    if (token.group === "call") return undefined;
    cursor.index += 1;
    return token.value;
  }
  if (token.kind === "string") {
    cursor.index += 1;
    return { kind: "opaque" };
  }
  if (token.kind === "word") {
    cursor.index += 1;
    consumePostfix(run, cursor);
    return { kind: "opaque" };
  }
  if (/^\d+$/.test(token.text)) {
    const digits = stripZeros(token.text);
    if (digits.length > DECIMAL_MAX.length) return undefined;
    cursor.index += 1;
    return {
      kind: "int",
      value: BigInt(digits),
      start: token.start,
      end: token.end,
    };
  }
  if (/^\d+\.\d+$/.test(token.text)) {
    cursor.index += 1;
    return { kind: "opaque" };
  }
  return undefined;
}

function consumePostfix(run: RunToken[], cursor: Cursor): void {
  while (cursor.index < run.length) {
    const next = run[cursor.index] as RunToken;
    if ("group" in next) {
      if (next.group !== "call") break;
      cursor.index += 1;
      continue;
    }
    if (next.text === ".") {
      const member = run[cursor.index + 1];
      if (member && "kind" in member && member.kind === "word") {
        cursor.index += 2;
        continue;
      }
      break;
    }
    if (next.text === "[") {
      const key = run[cursor.index + 1];
      const close = run[cursor.index + 2];
      if (
        key &&
        "kind" in key &&
        key.kind === "string" &&
        close &&
        "text" in close &&
        close.text === "]"
      ) {
        cursor.index += 3;
        continue;
      }
      break;
    }
    if (next.kind === "word" && next.text.toLowerCase() === "over") {
      const spec = run[cursor.index + 1];
      if (spec && "group" in spec && spec.group === "call") {
        cursor.index += 2;
        continue;
      }
    }
    break;
  }
}

function combineBinary(
  lhs: ExprValue,
  op: "+" | "-" | "*" | "/" | "%",
  rhs: ExprValue,
): ExprValue {
  if (
    (op === "+" || op === "-" || op === "*") &&
    lhs.kind !== "opaque" &&
    rhs.kind !== "opaque"
  ) {
    if (lhs.kind === "overflow" || rhs.kind === "overflow") {
      return { kind: "overflow", start: lhs.start, end: rhs.end };
    }
    const value =
      op === "*"
        ? lhs.value * rhs.value
        : op === "+"
          ? lhs.value + rhs.value
          : lhs.value - rhs.value;
    if (absExceedsMax(value)) {
      return { kind: "overflow", start: lhs.start, end: rhs.end };
    }
    return { kind: "int", value, start: lhs.start, end: rhs.end };
  }
  return { kind: "opaque", overflow: overflowSpan(lhs) ?? overflowSpan(rhs) };
}

function tokenText(token: RunToken | undefined): string {
  return token && "text" in token ? token.text : "";
}

/** Whether |value| exceeds Decimal::MAX. */
function absExceedsMax(value: bigint): boolean {
  return value > MAX_INTEGER || value < -MAX_INTEGER;
}
