import type { QueryResult } from "@rustledger/wasm";
import { blankBlockComments, blankStringLiterals } from "./bql-guard-scans";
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
 * - A `+`/`-`/`*` expression over pure integer literals that BigInt-evaluates
 *   past ±Decimal::MAX at any intermediate refuses, respecting grouping and
 *   standard precedence. Runs with `/`, `%`, dots, identifiers, or invalid
 *   operator shapes abstain (division semantics and decimal overflow
 *   are unprobed); bare `YYYY-MM-DD` dates scan as runs but always
 *   evaluate in range, so they can never fire.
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
  const unquoted = blankStringLiterals(blankBlockComments(query, true), true);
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
type IntegerResult = bigint | "overflow";
type RunToken = Token | (Span & { value: IntegerResult });
type Group = { open: Token; outer: RunToken[]; operand: boolean };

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
  "matches",
  ",",
  ";",
  "=",
  "<",
  ">",
  "!",
  "~",
]);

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
        previous && "kind" in previous && previous.kind === "word";
      groups.push({ open: token, outer: run, operand: !followsName });
      run = [];
    } else if (token.text === ")") {
      const group = groups.pop();
      if (!group) return undefined;
      const result = evaluateRun(run);
      if (group.operand && result !== undefined) {
        group.outer.push({
          start: group.open.start,
          end: token.end,
          value: result,
        });
      } else {
        const span = overflowInRun(run, result);
        if (span) return span;
        // A call, subquery, or unsupported group is an opaque operand.
        group.outer.push(group.open);
      }
      run = group.outer;
    } else if (EXPR_BOUNDARY.has(token.text.toLowerCase())) {
      const span = overflowInRun(run, evaluateRun(run));
      if (span) return span;
      const group = groups.at(-1);
      if (group) group.operand = false;
      run = [];
    } else {
      run.push(token);
    }
  }
  return groups.length === 0 ? overflowInRun(run, evaluateRun(run)) : undefined;
}

function overflowInRun(
  run: RunToken[],
  result: IntegerResult | undefined,
): Span | undefined {
  const first = run[0];
  const last = run.at(-1);
  if (result === "overflow" && first && last) {
    return { start: first.start, end: last.end };
  }
  // The surrounding run can be opaque while an explicit, pure integer
  // group in it still overflows before its parent can use the value.
  return run.find((token) => "value" in token && token.value === "overflow");
}

/** Validate the run, then check multiplication chains and additive terms. */
function evaluateRun(run: RunToken[]): IntegerResult | undefined {
  const values: bigint[] = [];
  const ops: string[] = [];
  let expectOperand = true;
  let sign = BigInt(1);
  let groupOverflow = false;
  for (const token of run) {
    const text = "text" in token ? token.text : "";
    const digits = /^\d+$/.test(text) ? stripZeros(text) : undefined;
    const value =
      "value" in token
        ? token.value
        : digits !== undefined && digits.length <= DECIMAL_MAX.length
          ? BigInt(digits)
          : undefined;
    if (value !== undefined) {
      if (!expectOperand) return undefined;
      if (value === "overflow") groupOverflow = true;
      values.push(value === "overflow" ? BigInt(0) : sign * value);
      sign = BigInt(1);
      expectOperand = false;
    } else {
      if (text !== "+" && text !== "-" && text !== "*") return undefined;
      if (expectOperand) {
        if (text === "*") return undefined;
        if (text === "-") sign = -sign;
      } else {
        ops.push(text);
        expectOperand = true;
      }
    }
  }
  if (expectOperand) return undefined;
  if (groupOverflow) return "overflow";
  let acc = BigInt(0);
  let term = values[0] as bigint;
  let termSign = BigInt(1);
  for (const [index, operator] of ops.entries()) {
    const rhs = values[index + 1] as bigint;
    if (operator === "*") {
      term *= rhs;
      if (absExceedsMax(term)) return "overflow";
    } else {
      acc += termSign * term;
      if (absExceedsMax(acc)) return "overflow";
      termSign = operator === "+" ? BigInt(1) : BigInt(-1);
      term = rhs;
    }
  }
  acc += termSign * term;
  return absExceedsMax(acc) ? "overflow" : acc;
}

/** Whether |value| exceeds Decimal::MAX. */
function absExceedsMax(value: bigint): boolean {
  return value > MAX_INTEGER || value < -MAX_INTEGER;
}
