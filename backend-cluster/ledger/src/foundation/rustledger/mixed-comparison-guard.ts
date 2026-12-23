import type { QueryResult } from "@rustledger/wasm";
import {
  blankCommentsAndStrings,
  type MayStart,
  matchesWhere,
  withQuotedColumnsBare,
} from "./bql-guard-scans";
import { maskShadowedAliases } from "./bql-select-scopes";
import { ANY_TABLE_COLUMN } from "./stock-table-columns";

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
 *   int and engine-only `startswith`/`endswith` → bool);
 *   `sum`/`min`/`max`/`first`/`last` pass their argument's class through,
 *   and `neg` passes numeric and composite classes through (`neg` stays
 *   outside `PASSTHROUGH_FUNCTIONS` so `date-arithmetic-guard.ts` never
 *   treats `neg(date)` as a date). Unknown, overloaded, and object-typed
 *   functions abstain, as do arithmetic over columns and CASE.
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
 * - `AS <name>` alias shadowing is scoped per `SELECT` and per clause
 *   (w31-routine/612): in `SELECT`, `FROM`, and `WHERE`, aliases declared in
 *   that same `SELECT` list never shadow base columns (nor function calls);
 *   only outer queries over a `FROM (SELECT …)` subquery projecting a
 *   non-identity `AS <name>` alias, and post-SELECT alias positions where
 *   `@rustledger/wasm` binds the alias (`GROUP BY` / `PIVOT BY` standalone
 *   keys, `ORDER BY` standalone keys, and `HAVING` references outside
 *   function calls), skip the shadowed column name. Parenthesized operands,
 *   calls, `IN` lists, and predicate groups are scanned bottom-up in one
 *   linear pass (w23-routine/193, w31-routine/530) so inner comparisons fire
 *   before each group collapses to a placeholder of its resolved class
 *   (`bool` for non-subquery, non-CASE predicate groups).
 *   Inequalities and BETWEEN need no guard (loud on both sides, it.5659).
 *
 * Remove once the engine coerces or refuses mixed comparisons; the live
 * check in `scripts/verify-rustledger.ts` shows when.
 */
type ScalarClass = "str" | "date" | "bool" | "number";

const DATE_COLUMNS = new Set(["date", "cost_date"]);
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
  "account_balance",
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
  "weekday",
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
  "abs",
  "decimal",
  "getprice",
  "number",
  "round",
  "safediv",
]);
export const BOOL_FUNCTIONS = new Set([
  "bool",
  "empty",
  "endswith",
  "has_account",
  "startswith",
]);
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
  "units",
  "convert",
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

const KNOWN_COLUMNS: ReadonlySet<string> = new Set([
  ...DATE_COLUMNS,
  ...NUMBER_COLUMNS,
  ...STR_COLUMNS,
  ...COMPOSITE_COLUMNS,
]);
const NO_SHADOWED: ReadonlySet<string> = new Set();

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

/** Clause and operator keywords that can directly precede an operand. */
const OPERAND_BOUNDARY_KEYWORDS = new Set([
  "select",
  "distinct",
  "all",
  "from",
  "where",
  "group",
  "by",
  "having",
  "order",
  "pivot",
  "limit",
  "offset",
  "balances",
  "journal",
  "print",
  "open",
  "close",
  "clear",
  "on",
  "at",
  "to",
  "as",
  "asc",
  "desc",
  "and",
  "or",
  "not",
  "in",
  "is",
  "like",
  "between",
  "case",
  "when",
  "then",
  "else",
  "end",
  "union",
  "intersect",
  "except",
  "any",
  "some",
  "filter",
  "over",
]);

/** Words that cannot name a function call when followed by `(`. */
const NON_CALL_KEYWORDS = new Set([
  ...OPERAND_BOUNDARY_KEYWORDS,
  "true",
  "false",
  "null",
]);

const UNKNOWN_TOKEN = "__mc_unknown__";

type Frame =
  | { kind: "root" | "group"; parts: string[] }
  | { kind: "call"; fn: string; parts: string[] }
  | { kind: "in-list"; inLeft: OperandClass; parts: string[] };

/** The query error for a mixed-type comparison, or `undefined`. */
export function mixedComparisonError(query: string): QueryResult | undefined {
  // Mask scoped shadowed column mentions before blanking literals so quoted
  // aliases (`AS "date"`) remain visible to `selectScopes`, while string
  // literals and block comments still cannot trigger comparisons. A quoted
  // column name (`"year"`) is the column (w6/m14).
  const unquoted = blankCommentsAndStrings(
    maskShadowedAliases(
      withQuotedColumnsBare(query, ANY_TABLE_COLUMN),
      KNOWN_COLUMNS,
      UNKNOWN_TOKEN,
    ),
  );
  // Pick date/composite placeholders that cannot collide with user identifiers.
  let suffix = "";
  while (
    unquoted.includes(`__mc_date${suffix}__`) ||
    unquoted.includes(`__mc_composite${suffix}__`)
  ) {
    suffix += "_";
  }
  const dateToken = `__mc_date${suffix}__`;
  const compositeToken = `__mc_composite${suffix}__`;
  const classify = (text: string): OperandClass => {
    const trimmed = text.trim();
    if (trimmed === dateToken) return "date";
    if (trimmed === compositeToken) return "composite";
    return classifyOperand(trimmed, NO_SHADOWED);
  };
  const classifyExpr = (expr: string): OperandClass => {
    const trimmed = expr.trim();
    if (trimmed === "" || trimmed.includes(",")) return "unknown";
    if (/\b(?:select|case)\b/i.test(trimmed)) return "unknown";
    if (PREDICATE_OPERATOR.test(trimmed)) return "bool";
    return classify(trimmed);
  };
  const classifyCall = (fn: string, args: string): OperandClass => {
    if (fn === "") return "unknown";
    if (PASSTHROUGH_FUNCTIONS.has(fn)) {
      const arg = args.trim();
      if (arg === "" || arg === "*" || arg.includes(",")) return "unknown";
      return classifyExpr(arg.replace(/^(?:distinct|all)\s+/i, ""));
    }
    if (fn === "neg") {
      const arg = args.trim();
      if (arg === "" || arg.includes(",")) return "unknown";
      const argClass = classifyExpr(arg);
      return argClass === "number" || argClass === "composite"
        ? argClass
        : "unknown";
    }
    if (STR_FUNCTIONS.has(fn)) return "str";
    if (INT_FUNCTIONS.has(fn) || DECIMAL_FUNCTIONS.has(fn)) return "number";
    if (BOOL_FUNCTIONS.has(fn)) return "bool";
    if (DATE_FUNCTIONS.has(fn)) return "date";
    if (COMPOSITE_FUNCTIONS.has(fn)) return "composite";
    return "unknown";
  };

  // Single-pass bottom-up parenthesis evaluation (w31-routine/530): each
  // closed group, call, or `IN (...)` list checks its own comparisons first
  // and collapses into a constant-size placeholder in its parent frame, so
  // nested parentheses and `IN` lists stay strictly linear in query length.
  const stack: Frame[] = [{ kind: "root", parts: [] }];
  let segStart = 0;
  for (let i = 0; i < unquoted.length; i += 1) {
    const ch = unquoted[i];
    if (ch !== "(" && ch !== ")") continue;
    const top = stack[stack.length - 1] as Frame;
    if (i > segStart) top.parts.push(unquoted.slice(segStart, i));
    segStart = i + 1;
    if (ch === "(") {
      stack.push(openParenFrame(top.parts, classify));
      continue;
    }
    if (stack.length === 1) {
      top.parts.push(")");
      continue;
    }
    const closed = stack.pop() as Frame;
    const parent = stack[stack.length - 1] as Frame;
    const inner = closed.parts.join("");
    const innerErr = scanComparisons(inner, classify);
    if (innerErr !== undefined) return innerErr;
    if (closed.kind === "in-list") {
      const inErr = checkInList(closed.inLeft, inner, classifyExpr);
      if (inErr !== undefined) return inErr;
      // Leave the preceding `IN` intact so an enclosing `(x IN (...))` group
      // still classifies as a boolean predicate, without inventing a typed
      // operand next to any following `=`.
      parent.parts.push(` ${UNKNOWN_TOKEN} `);
    } else if (closed.kind === "call") {
      parent.parts.push(
        placeholderFor(
          classifyCall(closed.fn, inner),
          dateToken,
          compositeToken,
        ),
      );
    } else {
      parent.parts.push(
        placeholderFor(classifyExpr(inner), dateToken, compositeToken),
      );
    }
  }
  if (unquoted.length > segStart) {
    (stack[stack.length - 1] as Frame).parts.push(unquoted.slice(segStart));
  }
  for (const frame of stack) {
    if (frame.parts.length === 0) continue;
    const err = scanComparisons(frame.parts.join(""), classify);
    if (err !== undefined) return err;
  }
  return undefined;
}

function scanComparisons(
  text: string,
  classify: (text: string) => OperandClass,
): QueryResult | undefined {
  for (const m of matchesWhere(text, COMPARED, comparisonMayStart(text))) {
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

function checkInList(
  left: OperandClass,
  inner: string,
  classifyExpr: (expr: string) => OperandClass,
): QueryResult | undefined {
  if (left !== "date" && left !== "number") return undefined;
  if (/\bselect\b/i.test(inner)) return undefined;
  let mismatched: ScalarClass | "composite" | undefined;
  for (const part of inner.split(",")) {
    const el = part.trim();
    if (el === "") continue;
    const cls = classifyExpr(el);
    if (cls === "null") continue;
    if (cls === "unknown" || cls === left) return undefined;
    if (mismatched === undefined) mismatched = cls;
  }
  return mismatched === undefined
    ? undefined
    : mixedError(`IN compares ${left} to ${mismatched} values`);
}

function placeholderFor(
  cls: OperandClass,
  dateToken: string,
  compositeToken: string,
): string {
  switch (cls) {
    case "str":
      return " '' ";
    case "date":
      return ` ${dateToken} `;
    case "bool":
      return " true ";
    case "number":
      return " 0 ";
    case "null":
      return " null ";
    case "composite":
      return ` ${compositeToken} `;
    case "unknown":
      return ` ${UNKNOWN_TOKEN} `;
  }
}

const isDigit = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= "0" && ch <= "9";
const isIdentStart = (ch: string | undefined): boolean =>
  ch !== undefined &&
  ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_");
const isWordChar = (ch: string | undefined): boolean =>
  isIdentStart(ch) || isDigit(ch);
const isSpace = (ch: string | undefined): boolean =>
  ch !== undefined && /\s/.test(ch);
/** What a number operand of {@link COMPARED} is written with. */
const isNumberChar = (ch: string | undefined): boolean =>
  ch !== undefined && (/[\d.+\-*/%]/.test(ch) || isSpace(ch));

type TailPos = { part: number; index: number };

/** Backward cursor over a frame's chunk list without joining the whole frame. */
class TailReader {
  private part: number;
  private index: number;

  constructor(private readonly parts: string[]) {
    this.part = parts.length - 1;
    this.index = -1;
    this.sync();
  }

  private sync(): void {
    while (this.part >= 0 && (this.parts[this.part] as string).length === 0) {
      this.part -= 1;
    }
    this.index =
      this.part >= 0 ? (this.parts[this.part] as string).length - 1 : -1;
  }

  save(): TailPos {
    return { part: this.part, index: this.index };
  }

  restore(pos: TailPos): void {
    this.part = pos.part;
    this.index = pos.index;
  }

  peek(): string | undefined {
    return this.part >= 0
      ? (this.parts[this.part] as string)[this.index]
      : undefined;
  }

  step(): void {
    if (this.part < 0) return;
    this.index -= 1;
    if (this.index < 0) {
      this.part -= 1;
      this.sync();
    }
  }

  skipSpaces(): void {
    while (isSpace(this.peek())) this.step();
  }

  readWhile(predicate: (ch: string | undefined) => boolean): string {
    const chars: string[] = [];
    while (predicate(this.peek())) {
      chars.push(this.peek() as string);
      this.step();
    }
    return chars.reverse().join("");
  }

  truncate(): void {
    if (this.part < 0) {
      this.parts.length = 0;
      return;
    }
    this.parts.length = this.part + 1;
    const kept = (this.parts[this.part] as string).slice(0, this.index + 1);
    if (kept.length === 0) this.parts.pop();
    else this.parts[this.part] = kept;
  }
}

/** Decide whether `(` opens an `IN` list, a function call, or a paren group. */
function openParenFrame(
  parentParts: string[],
  classify: (text: string) => OperandClass,
): Frame {
  const reader = new TailReader(parentParts);
  reader.skipSpaces();
  if (!isWordChar(reader.peek())) return { kind: "group", parts: [] };
  const word = reader.readWhile(isWordChar);
  if (!isIdentStart(word[0])) return { kind: "group", parts: [] };
  if (reader.peek() === ".") {
    while (reader.peek() === ".") {
      reader.step();
      reader.readWhile(isWordChar);
    }
    reader.truncate();
    return { kind: "call", fn: "", parts: [] };
  }
  const lower = word.toLowerCase();
  if (lower === "in") {
    reader.skipSpaces();
    const beforeNot = reader.save();
    if (isWordChar(reader.peek())) {
      const maybeNot = reader.readWhile(isWordChar);
      if (maybeNot.toLowerCase() !== "not" || reader.peek() === ".") {
        reader.restore(beforeNot);
      }
    }
    return {
      kind: "in-list",
      inLeft: readLeftOperandBeforeIn(reader, classify),
      parts: [],
    };
  }
  if (NON_CALL_KEYWORDS.has(lower)) return { kind: "group", parts: [] };
  reader.truncate();
  return { kind: "call", fn: lower, parts: [] };
}

type CallOrGroupFrame =
  | { kind: "root" | "group"; parts: string[] }
  | { kind: "call"; fn: string; parts: string[] };

/**
 * Pick an underscore suffix that keeps a guard's synthetic placeholders
 * disjoint from every identifier in `text` (case-insensitively). `scan` must
 * be global and capture the existing suffix in group 1.
 */
export function uniquePlaceholderSuffix(text: string, scan: RegExp): string {
  let maxSuffix = -1;
  for (const m of text.matchAll(scan)) {
    const len = (m[1] as string).length;
    if (len > maxSuffix) maxSuffix = len;
  }
  return maxSuffix < 0 ? "" : "_".repeat(maxSuffix + 1);
}

/**
 * Single-pass, linear-time bottom-up parenthesis and call evaluator shared by
 * query guards (w31-routine/534, w31-routine/538). Each closed group or call
 * runs `scan` on its flattened body first, then collapses into a constant-size
 * placeholder in its parent frame.
 */
export function scanCallAndGroupFrames<T>(
  text: string,
  placeholders: ReadonlySet<string>,
  handlers: {
    scan: (frameText: string) => T | undefined;
    collapseCall: (fn: string, inner: string) => string;
    collapseGroup: (inner: string) => string;
  },
): T | undefined {
  const stack: CallOrGroupFrame[] = [{ kind: "root", parts: [] }];
  let segStart = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch !== "(" && ch !== ")") continue;
    const top = stack[stack.length - 1] as CallOrGroupFrame;
    if (i > segStart) top.parts.push(text.slice(segStart, i));
    segStart = i + 1;
    if (ch === "(") {
      stack.push(openCallOrGroupFrame(top.parts, placeholders));
      continue;
    }
    if (stack.length === 1) {
      top.parts.push(")");
      continue;
    }
    const closed = stack.pop() as CallOrGroupFrame;
    const parent = stack[stack.length - 1] as CallOrGroupFrame;
    const inner = closed.parts.join("");
    const innerResult = handlers.scan(inner);
    if (innerResult !== undefined) return innerResult;
    parent.parts.push(
      closed.kind === "call"
        ? handlers.collapseCall(closed.fn, inner)
        : handlers.collapseGroup(inner),
    );
  }
  if (text.length > segStart) {
    (stack[stack.length - 1] as CallOrGroupFrame).parts.push(
      text.slice(segStart),
    );
  }
  for (const frame of stack) {
    if (frame.parts.length === 0) continue;
    const result = handlers.scan(frame.parts.join(""));
    if (result !== undefined) return result;
  }
  return undefined;
}

/** Decide whether `(` opens a function call or a grouping parenthesis frame. */
function openCallOrGroupFrame(
  parentParts: string[],
  placeholders: ReadonlySet<string>,
): CallOrGroupFrame {
  const reader = new TailReader(parentParts);
  reader.skipSpaces();
  if (!isWordChar(reader.peek())) return { kind: "group", parts: [] };
  const word = reader.readWhile(isWordChar);
  if (!isIdentStart(word[0])) return { kind: "group", parts: [] };
  if (reader.peek() === ".") {
    while (reader.peek() === ".") {
      reader.step();
      reader.readWhile(isWordChar);
    }
    reader.truncate();
    return { kind: "call", fn: "", parts: [] };
  }
  const lower = word.toLowerCase();
  if (NON_CALL_KEYWORDS.has(lower) || placeholders.has(lower)) {
    return { kind: "group", parts: [] };
  }
  reader.truncate();
  return { kind: "call", fn: lower, parts: [] };
}

/** Classify the single operand sitting immediately before `[NOT] IN (`. */
function readLeftOperandBeforeIn(
  reader: TailReader,
  classify: (text: string) => OperandClass,
): OperandClass {
  reader.skipSpaces();
  const ch = reader.peek();
  if (ch === "'") {
    reader.step();
    if (reader.peek() !== "'") return "unknown";
    reader.step();
    return isOperandBoundaryBefore(reader) ? "str" : "unknown";
  }
  if (!isWordChar(ch)) return "unknown";
  const endPos = reader.save();
  const word = reader.readWhile(isWordChar);
  if (/^\d+$/.test(word)) {
    reader.restore(endPos);
    const run = reader
      .readWhile(isNumberChar)
      .trim()
      .replace(/^([+-])\s+/, "$1");
    return isOperandBoundaryBefore(reader) ? classify(run) : "unknown";
  }
  if (!isIdentStart(word[0])) return "unknown";
  let operand = word;
  if (reader.peek() === ".") {
    reader.step();
    const prefix = reader.readWhile(isWordChar);
    if (!isIdentStart(prefix[0]) || reader.peek() === ".") return "unknown";
    operand = `${prefix}.${word}`;
  } else if (OPERAND_BOUNDARY_KEYWORDS.has(word.toLowerCase())) {
    return "unknown";
  }
  reader.skipSpaces();
  if (reader.peek() === "+" || reader.peek() === "-") {
    reader.step();
    if (!isOperandBoundaryBefore(reader)) return "unknown";
    return classify(operand) === "number" ? "number" : "unknown";
  }
  return isOperandBoundaryBefore(reader) ? classify(operand) : "unknown";
}

function isOperandBoundaryBefore(reader: TailReader): boolean {
  reader.skipSpaces();
  const ch = reader.peek();
  if (ch === undefined) return true;
  if (
    ch === "," ||
    ch === ";" ||
    ch === "=" ||
    ch === "!" ||
    ch === "<" ||
    ch === ">" ||
    ch === "~" ||
    ch === "("
  ) {
    return true;
  }
  if (!isWordChar(ch)) return false;
  const word = reader.readWhile(isWordChar);
  if (reader.peek() === ".") return false;
  return OPERAND_BOUNDARY_KEYWORDS.has(word.toLowerCase());
}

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
    if (head === "neg") {
      if (args === "") return "unknown";
      const argClass = classifyOperand(args, shadowed);
      return argClass === "number" || argClass === "composite"
        ? argClass
        : "unknown";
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
