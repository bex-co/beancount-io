import type { QueryResult } from "@rustledger/wasm";
import {
  blankBlockComments,
  blankStringLiterals,
  type MayStart,
  matchesWhere,
} from "./bql-guard-scans";

/**
 * Mixed-type `=` / `!=` / `IN` without coercion (w23-routine/132).
 *
 * rustledger 0.24.0 evaluates cross-type equality without any coercion:
 * `date = '2026-01-01'` and `number = '3000'` read constant-False even
 * where the typed comparison matches (and the `!=` / `NOT IN` mirrors
 * constant-True / match-all), while stock beanquery refuses every form
 * at compile time. The `IN` list shares the gap. Refused before the
 * query runs, naming the mismatched operand pair and the explicit typed
 * spelling.
 *
 * Operand classes resolve syntactically; anything unproven abstains, so
 * the guard never refuses a working query:
 *
 * - Columns carry stock 0.2.0's dtypes, read per table and consistent
 *   everywhere each name appears: date (`date`, `cost_date`), number
 *   (`number`, `cost_number`, `tolerance`, `year`, `month`, `day`,
 *   `lineno` — ints and decimals share one tower, which the engine
 *   coerces correctly), str (every other scalar column), and composite
 *   (sets, positions, amounts, inventories, metadata, entries,
 *   directives). `id` types as stock says (str) even though the engine
 *   projects numbers — that mistyping refuses earlier, in w23-routine/153's
 *   `id-column-guard`, so this entry only survives as defense in depth
 *   where the id guard does not scan.
 * - Literals: quoted text is str, digits are number (one tower),
 *   `YYYY-MM-DD` is date (stock's exact token — anything looser, like
 *   `2024-1-1`, reads as int arithmetic, exactly as stock reads it),
 *   `true`/`false` are bool. Pure-numeral arithmetic resolves number.
 * - Calls resolve through stock's `@function` outtypes (plus `count` →
 *   int); `sum`/`min`/`max`/`first`/`last` pass their argument's class
 *   through one level. Unknown, overloaded, and object-typed functions
 *   abstain, as do arithmetic over columns, CASE, and nested calls.
 * - `=` / `!=` fire when both sides resolve to different scalar
 *   classes. Either side composite defers to w23-routine/128's guard (except
 *   the amount/set columns 128's list misses — those fire here, since
 *   mixed is mixed); either side NULL abstains (the separate it.2342
 *   NULL-comparison family).
 *   The it.3215 int/str "benign leniency" does not survive parsing
 *   literals (`1 = '1'` reads FALSE), so no carve-out: stock refuses
 *   `equal(int, str)` and so does this guard.
 * - `IN` / `NOT IN` fire when the left side resolves date or number and
 *   every element resolves to another scalar class (NULLs skipped).
 *   str-left lists abstain — stock answers those leniently too — as do
 *   mixed-element lists with a matching member (both sides murky there)
 *   and bool-left lists (unprobed).
 * - A name shadowed by an `AS <name>` alias anywhere in the query is
 *   skipped, since the alias may retype it; redundant parens are
 *   stripped and subqueries kept, so `NOT (date = 'x')` still fires.
 *   Inequalities and BETWEEN need no guard (loud on both sides, it.5659).
 *
 * Remove once the engine coerces or refuses mixed comparisons; the live
 * check in `scripts/verify-rustledger.ts` shows when.
 */
type ScalarClass = "str" | "date" | "bool" | "number";

export const DATE_COLUMNS = new Set(["date", "cost_date"]);
const NUMBER_COLUMNS = new Set([
  "number",
  "cost_number",
  "tolerance",
  "year",
  "month",
  "day",
  "lineno",
]);
export const STR_COLUMNS = new Set([
  "type",
  "id",
  "filename",
  "location",
  "flag",
  "payee",
  "narration",
  "description",
  "account",
  "currency",
  "cost_currency",
  "cost_label",
  "posting_flag",
  "comment",
  "name",
]);
const COMPOSITE_COLUMNS = new Set([
  "tags",
  "links",
  "other_accounts",
  "accounts",
  "position",
  "price",
  "weight",
  "amount",
  "discrepancy",
  "balance",
  "meta",
  "entry",
  "open",
  "close",
]);
export const STR_FUNCTIONS = new Set([
  "account_sortkey",
  "commodity",
  "currency",
  "findfirst",
  "grep",
  "grepn",
  "joinstr",
  "leaf",
  "lower",
  "maxwidth",
  "parent",
  "quarter",
  "repr",
  "root",
  "splitcomp",
  "str",
  "subst",
  "substr",
  "upper",
]);
export const INT_FUNCTIONS = new Set([
  "count",
  "date_diff",
  "date_part",
  "day",
  "int",
  "length",
  "month",
  "year",
]);
export const DECIMAL_FUNCTIONS = new Set([
  "decimal",
  "getprice",
  "number",
  "round",
  "safediv",
]);
export const BOOL_FUNCTIONS = new Set(["bool", "empty", "has_account"]);
export const DATE_FUNCTIONS = new Set([
  "close_date",
  "date",
  "date_add",
  "date_bin",
  "date_trunc",
  "open_date",
  "parse_date",
  "today",
  "yearmonth",
]);
const COMPOSITE_FUNCTIONS = new Set([
  "cost",
  "value",
  "convert_amount",
  "convert_position",
  "convert_inventory",
  "filter_currency",
  "inventory_value",
  "only",
  "position_value",
]);
export const PASSTHROUGH_FUNCTIONS = new Set([
  "sum",
  "min",
  "max",
  "first",
  "last",
]);

const ALIAS_DEF = /\bas\s+([A-Za-z_]\w*)/gi;
// A name starts only at the first word character of its run of word
// characters and dots (`(?<!\w\.*)`): one that starts later in the run ends
// where the first one ends, so it fails where the first one failed. A date
// may still start after a dot (`x.2026-01-01 IN (…)`), where a name cannot
// end. Without this, `1.1.1.…` is read once from each of its digits
// (w31-routine/379).
export const IN_LIST =
  /\b((?:\d{4}-\d{2}-\d{2}|(?<!\w\.*)\w[\w.]*(?:\s*\([^()]*\))?))\s+(not\s+)?in\s*\(([^()]*)\)/gi;

const NUMBER = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const OPERAND = String.raw`(?:''|\d{4}-\d{2}-\d{2}|[+-]?${NUMBER}(?:\s*[-+*/%]\s*[+-]?${NUMBER})*|true|false|null|(?<![\w.])[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?(?:\s*\([^()]*\))?)`;
const EQUALS = String.raw`(?:!=|(?<![<>=!])=(?!=))`;
export const COMPARED = new RegExp(
  String.raw`(${OPERAND})\s*(${EQUALS})\s*(${OPERAND})`,
  "gi",
);
/** What follows the left operand of a {@link COMPARED} match. */
const COMPARED_REST = new RegExp(String.raw`\s*${EQUALS}\s*${OPERAND}`, "iy");

type OperandClass = ScalarClass | "composite" | "null" | "unknown";

/** A paren group holding any of these is a predicate, not a bare operand. */
const PREDICATE_OPERATOR = /[<>=!~]|\b(?:and|or|not|in|is|like|between)\b/i;

/** The query error for a mixed-type comparison, or `undefined`. */
export function mixedComparisonError(query: string): QueryResult | undefined {
  // String literals and block comments may compare mixed text.
  const unquoted = blankStringLiterals(blankBlockComments(query));
  const shadowed = new Set(
    [...unquoted.matchAll(ALIAS_DEF)].map((m) =>
      (m[1] as string).toLowerCase(),
    ),
  );
  const classify = (text: string): OperandClass =>
    classifyOperand(text, shadowed);
  for (const m of unquoted.matchAll(IN_LIST)) {
    const left = classify(m[1] as string);
    if (left !== "date" && left !== "number") continue;
    const elements = splitTopLevel(m[3] as string)
      .map(classify)
      .filter((c) => c !== "null");
    if (
      elements.length > 0 &&
      elements.every((c) => c !== "unknown" && c !== left)
    ) {
      return mixedError(
        `IN compares ${left} to ${elements[0] as string} values`,
      );
    }
  }
  // Redundant parens group an operand without changing it; calls and
  // subqueries keep theirs, and so does a group that holds a predicate:
  // `(1 < 2) = TRUE` compares two bools, but stripping would leave the
  // phantom `2 = TRUE` (w23-routine/193).
  let stripped = unquoted;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = stripped.replace(
      /(?<![A-Za-z_\w])\(([^()]*)\)/g,
      (group, inner: string) =>
        /\bselect\b/i.test(inner) || PREDICATE_OPERATOR.test(inner)
          ? group
          : ` ${inner} `,
    );
    if (next === stripped) break;
    stripped = next;
  }
  for (const m of matchesWhere(
    stripped,
    COMPARED,
    comparisonMayStart(stripped),
  )) {
    const left = classify(m[1] as string);
    const right = classify(m[3] as string);
    if (left === "unknown" || right === "unknown") continue;
    if (left === "null" || right === "null") continue;
    if (left === "composite" || right === "composite") {
      if (left === right) continue;
      return mixedError(`${left} compared to ${right} with ${m[2] as string}`);
    }
    if (left !== right) {
      return mixedError(`${left} compared to ${right} with ${m[2] as string}`);
    }
  }
  return undefined;
}

const isDigit = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= "0" && ch <= "9";
const isSpace = (ch: string | undefined): boolean =>
  ch !== undefined && /\s/.test(ch);
/** What a number operand of {@link COMPARED} is written with. */
const isNumberChar = (ch: string | undefined): boolean =>
  ch !== undefined && (/[\d.+\-*/%]/.test(ch) || isSpace(ch));

/**
 * Where a {@link COMPARED} match may start (w31-routine/379). Anything but a digit,
 * a sign or a `.` is tried as written. Those three can start only a date or
 * a number, written in the characters of {@link isNumberChar}, and one can
 * match only where the run of those characters it starts in ends on a
 * digit, with spaces at most before an `=` or `!=` and a right operand
 * there. Then it matches when what it starts reads as a whole number
 * operand to the end of that run, which one pass back over the run tells
 * for each of its offsets. Without this, an expression such as `1-1-1-…` is
 * read to its end once from each of its digits and signs.
 */
export function comparisonMayStart(text: string): MayStart {
  let runFrom = 0;
  let runEnd = 0;
  let reads: Uint8Array | undefined;
  return (at) => {
    const ch = text[at];
    if (!isDigit(ch) && ch !== "+" && ch !== "-" && ch !== ".") return true;
    if (at >= runEnd) {
      runFrom = at;
      runEnd = at;
      while (runEnd < text.length && isNumberChar(text[runEnd])) runEnd += 1;
      let end = runEnd;
      while (isSpace(text[end - 1])) end -= 1;
      COMPARED_REST.lastIndex = end;
      reads =
        isDigit(text[end - 1]) && COMPARED_REST.test(text)
          ? wholeNumberOperands(text, at, end)
          : undefined;
    }
    return reads?.[at - runFrom] === 1;
  };
}

/**
 * For each offset from `from` to `end`, 1 where the text from it to `end`
 * reads as a whole number operand of {@link COMPARED},
 * `[+-]?N(?:\s*[-+*\/%]\s*[+-]?N)*` with `N` `\d+(?:\.\d+)?|\.\d+` (a date
 * reads as one too). A number can end only where a digit run ends, so it
 * reads from each offset with what was read from the offsets after it.
 */
function wholeNumberOperands(
  text: string,
  from: number,
  end: number,
): Uint8Array {
  const size = end - from + 1;
  /** Offset of the first non-digit at or after each offset. */
  const digitsEnd = new Int32Array(size);
  /** Offset of the first non-space at or after each offset. */
  const nonSpace = new Int32Array(size);
  /** Reads `(?:\s*[-+*\/%]\s*[+-]?N)*` to `end`. */
  const rest = new Uint8Array(size);
  /** Reads `N` and then {@link rest}. */
  const number = new Uint8Array(size);
  /** Reads `[+-]?N` and then {@link rest}. */
  const whole = new Uint8Array(size);
  digitsEnd[size - 1] = end;
  nonSpace[size - 1] = end;
  rest[size - 1] = 1;
  const at = (offset: number) => offset - from;
  for (let i = end - 1; i >= from; i -= 1) {
    const ch = text[i];
    if (isDigit(ch)) {
      digitsEnd[at(i)] =
        isDigit(text[i + 1]) && i + 1 < end
          ? (digitsEnd[at(i + 1)] as number)
          : i + 1;
    } else {
      digitsEnd[at(i)] = i;
    }
    nonSpace[at(i)] = isSpace(ch) ? (nonSpace[at(i + 1)] as number) : i;
    if (isDigit(ch)) {
      const digits = digitsEnd[at(i)] as number;
      number[at(i)] =
        rest[at(digits)] === 1 ||
        (text[digits] === "." &&
          digits + 1 < end &&
          isDigit(text[digits + 1]) &&
          rest[at(digitsEnd[at(digits + 1)] as number)] === 1)
          ? 1
          : 0;
    } else if (ch === "." && i + 1 < end && isDigit(text[i + 1])) {
      number[at(i)] = rest[at(digitsEnd[at(i + 1)] as number)] as number;
    }
    const operator = nonSpace[at(i)] as number;
    if (operator < end && /[-+*/%]/.test(text[operator] as string)) {
      const next = nonSpace[at(operator + 1)] as number;
      if (next < end) {
        const signed = text[next] === "+" || text[next] === "-";
        rest[at(i)] = number[at(signed ? next + 1 : next)] as number;
      }
    }
    whole[at(i)] = number[at(ch === "+" || ch === "-" ? i + 1 : i)] as number;
  }
  return whole;
}

function mixedError(detail: string): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `Mixed-type comparison (${detail}) is not supported by this query engine: it would silently answer FALSE (TRUE for !=) without coercing. Compare same-typed values instead — date('…') for dates, bare 3000 for decimals.`,
        code: null,
        phase: "query",
        hint: "Rewrite the comparison with same-typed operands, e.g. date = date('2026-01-01').",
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

/**
 * Resolve an operand's class, or unknown/null when unproven. Also reads the
 * other side of a metadata comparison (`stock-meta-comparisons.ts`).
 */
export function classifyOperand(
  text: string,
  shadowed: ReadonlySet<string>,
): OperandClass {
  const trimmed = text.trim();
  if (trimmed === "''") return "str";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return "date";
  if (/^(?:true|false)$/i.test(trimmed)) return "bool";
  if (/^null$/i.test(trimmed)) return "null";
  if (
    /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:\s*[-+*/%]\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+))*$/.test(
      trimmed,
    )
  ) {
    return "number";
  }
  const call = /^([A-Za-z_]\w*)\s*\(([\s\S]*)\)$/.exec(trimmed);
  const head = (
    call ? call[1] : (trimmed.split(".").pop() as string)
  ).toLowerCase();
  if (shadowed.has(head)) return "unknown";
  if (call) {
    const args = (call[2] as string).trim();
    if (PASSTHROUGH_FUNCTIONS.has(head)) {
      if (args === "" || args === "*") return "unknown";
      return classifyOperand(
        args.replace(/^(?:distinct|all)\s+/i, ""),
        shadowed,
      );
    }
    if (STR_FUNCTIONS.has(head)) return "str";
    if (INT_FUNCTIONS.has(head) || DECIMAL_FUNCTIONS.has(head)) return "number";
    if (BOOL_FUNCTIONS.has(head)) return "bool";
    if (DATE_FUNCTIONS.has(head)) return "date";
    if (COMPOSITE_FUNCTIONS.has(head)) return "composite";
    return "unknown";
  }
  if (DATE_COLUMNS.has(head)) return "date";
  if (NUMBER_COLUMNS.has(head)) return "number";
  if (STR_COLUMNS.has(head)) return "str";
  if (COMPOSITE_COLUMNS.has(head)) return "composite";
  return "unknown";
}

/**
 * Split on commas outside any paren level. The single shared copy: the
 * GROUP-BY coverage guard splits SELECT lists through this too.
 */
export function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}
