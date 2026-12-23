/**
 * Static SELECT-expression typer for empty and all-NULL shell columns
 * (w23-routine/164).
 *
 * The engine names a column for its expression text (`upper(payee)`,
 * `number + 1`, `1`, `'a'`), and with no values to sniff, the name rule can
 * only shrug `str` — misreporting `year(date)` as str and `sum(number)` as
 * str, while all-NULL `number + 1` flips Decimal whenever a value shows up.
 * This typer reports the static type instead: literals, function and
 * aggregate outtypes, and operators, with bare columns falling back to the
 * name rule (which is what leaf typing already is).
 *
 * The tower is stock beanquery 0.2.0's, probed per rule through its reported
 * column types: int+int stays int, any Decimal widens, `/` always widens to
 * Decimal, `%` follows the tower, comparisons/IN/BETWEEN/IS/AND/OR/NOT
 * report bool, `+` concatenates strings, date+int stays date, date−date
 * counts days as int. Every function outtype below was additionally verified
 * live against the engine (values, not just stock's registry): a function
 * the engine lacks or types differently stays unlisted and reports
 * `unknown` — never a confidently wrong concrete type. `~` is an engine-only
 * regex match reporting bool.
 *
 * The input is engine-emitted column text (normalized spacing, original
 * case), so matching is case-insensitive and whitespace-tolerant. Parsing is
 * deliberately shallow: single-level calls with quote-aware argument
 * splitting, n-ary operator chains folded left to right (the tower is
 * associative on types), recursion only into nested structure with a depth
 * cap. Anything unparseable reports `undefined` (the caller says `unknown`).
 */
import {
  BOOL_FUNCTIONS,
  DATE_FUNCTIONS,
  DECIMAL_FUNCTIONS,
  INT_FUNCTIONS,
  PASSTHROUGH_FUNCTIONS,
} from "@/foundation/rustledger/mixed-comparison-guard";

/**
 * BQL functions returning strings (w23-routine/146): stock beanquery 0.2.0's
 * str-typed functions (`query_env.py`), each verified live against the
 * engine — except `repr`, which rustledger does not implement, and
 * `commodity`, whose engine outtype was never verified (w23-routine/164).
 */
export const STRING_FUNCTIONS = new Set([
  "str",
  "upper",
  "lower",
  "substr",
  "subst",
  "leaf",
  "parent",
  "root",
  "weekday",
  "quarter",
  "currency",
  "maxwidth",
  "grep",
  "grepn",
  "splitcomp",
  "joinstr",
  "findfirst",
  "account_sortkey",
]);

const INT_RE = /^[+-]?\d+$/;
const DECIMAL_RE = /^[+-]?(?:\d+\.\d*|\.\d+)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A date literal at `lastIndex`, whose hyphens subtract nothing (w6/017). */
const DATE_AT_RE = /(?<![\w$.])\d{4}-\d{2}-\d{2}(?![\w$.])/y;
/** One (optionally dotted) identifier: a bare column reference. */
export const IDENT_RE = /^[A-Za-z_][\w$]*(\.[A-Za-z_][\w$]*)*$/;

/**
 * The columns of another type than `str` that a double-quoted name reads as.
 * Stock reads `"number"` as the column when it names one of the table's, as
 * written, and as a string otherwise (`"NUMBER"`, `"hello"`); since 0.25 the
 * engine does too, where 0.24 read every one as a string (w6/025, w6/m14).
 * Across the tables, as the engine reads them: `"number"` on `#entries`,
 * which has no such column, is a string there and typed as the column here.
 */
const QUOTED_COLUMNS = new Set([
  "date",
  "year",
  "month",
  "day",
  "id",
  "lineno",
  "number",
  "cost_number",
  "cost_date",
  "tags",
  "links",
  "other_accounts",
  "accounts",
  "price",
  "weight",
  "cost",
  "amount",
  "discrepancy",
  "tolerance",
  "balance",
  "account_balance",
  "meta",
  "entry",
  "position",
  "open",
  "close",
]);

/** The column `text`, exactly one double-quoted name, reads as, if any. */
export function quotedColumn(text: string): string | undefined {
  const match = /^"([a-z_]+)"$/u.exec(text.trim());
  return match !== null && QUOTED_COLUMNS.has(match[1]!) ? match[1] : undefined;
}

/**
 * `text` in lower case but for its quoted literals, whose case decides
 * whether a double-quoted name is a column ({@link quotedColumn}).
 */
function lowerOutsideQuotes(text: string): string {
  return text.replace(/('[^']*'?|"[^"]*"?)|[^'"]+/gu, (part, quoted) =>
    quoted === undefined ? part.toLowerCase() : part,
  );
}
const CALL_HEAD_RE = /^([A-Za-z_][\w$]*)\s*\(/;
const MAX_DEPTH = 50;

/** `round` and `abs` preserve int-vs-Decimal (stock and engine agree); not a flat Decimal. */
const NUMERIC_PRESERVING = new Set(["round", "abs"]);
const SUM_HEAD = "sum";

/**
 * Bool operators needing operands on both sides. Word operators match whole
 * words only, so `oranges` and `android` never read as `OR`/`AND`.
 */
const BOOL_PAIR_RES = [
  /(?<![\w$])or(?![\w$])/,
  /(?<![\w$])and(?![\w$])/,
  /!=/,
  /<>/,
  /<=/,
  />=/,
  /~/,
  /=(?!=)/,
  /<(?!=)/,
  />(?!=)/,
];

/** Bool operators needing an operand on the left (`x IN ...`, `x IS ...`). */
const BOOL_LEFT_RES = [
  /(?<![\w$])in(?![\w$])/,
  /(?<![\w$])between(?![\w$])/,
  /(?<![\w$])is(?![\w$])/,
];

/**
 * The static dtype of one SELECT item's text, or `undefined` when it cannot
 * be typed. `leafType` types bare column references (the name rule).
 */
export function typeOfSelectExpression(
  columnText: string,
  leafType: (leaf: string) => string,
): string | undefined {
  return typeOf(lowerOutsideQuotes(columnText.trim()), leafType, 0);
}

function typeOf(
  text: string,
  leafType: (leaf: string) => string,
  depth: number,
): string | undefined {
  const expr = text.trim();
  if (expr === "" || depth > MAX_DEPTH) return undefined;
  const column = quotedColumn(expr);
  if (column !== undefined) return leafType(column);
  const literal = typeOfLiteral(expr);
  if (literal !== undefined) return literal;
  const inner = unwrapParens(expr);
  if (inner !== undefined) return typeOf(inner, leafType, depth + 1);
  const call = parseCall(expr);
  if (call !== undefined) {
    return typeOfCall(call.head, call.argsText, leafType, depth);
  }
  if (hasBoolShape(expr)) return "bool";
  const arithmetic = typeOfArithmetic(expr, leafType, depth);
  if (arithmetic !== undefined) return arithmetic;
  const unary = stripUnary(expr);
  if (unary !== undefined) return typeOf(unary, leafType, depth + 1);
  if (IDENT_RE.test(expr)) return leafType(expr);
  return undefined;
}

/** Stock's types for a value made of amounts. */
type AmountKind = "Amount" | "Position" | "Inventory";

const AMOUNT_KINDS: ReadonlySet<string> = new Set([
  "Amount",
  "Position",
  "Inventory",
]);

/** Aggregates whose value is one of their argument's (stock's `Any` signature). */
const SAME_KIND_AGGREGATES = new Set(["first", "last", "min", "max"]);

/**
 * What stock beanquery 0.2.0 (`query_env.py`) returns for each function over
 * amounts, positions and inventories, by its first argument's type. A type
 * the function does not take is missing, so it reads `undefined`.
 */
const AMOUNT_KIND_CALLS: ReadonlyMap<
  string,
  Partial<Record<AmountKind, AmountKind>>
> = new Map([
  ["units", { Position: "Amount", Inventory: "Inventory" }],
  ["cost", { Position: "Amount", Inventory: "Inventory" }],
  ["value", { Position: "Amount", Inventory: "Inventory" }],
  ["convert", { Amount: "Amount", Position: "Amount", Inventory: "Inventory" }],
  ["neg", { Amount: "Amount", Position: "Position", Inventory: "Inventory" }],
  [
    "possign",
    { Amount: "Amount", Position: "Position", Inventory: "Inventory" },
  ],
  ["abs", { Position: "Position", Inventory: "Inventory" }],
  ["filter_currency", { Position: "Position", Inventory: "Inventory" }],
  [
    "sum",
    { Amount: "Inventory", Position: "Inventory", Inventory: "Inventory" },
  ],
]);

/**
 * Stock's type for a SELECT item made of amounts, positions or inventories:
 * `Amount`, `Position` or `Inventory`, or `undefined` for anything else or
 * anything it cannot read (w5/1247). The engine's cell does not say: it
 * answers `convert(sum(position), 'USD')` and `cost(sum(position))`, stock
 * Inventories, with one Amount. `leafType` types a bare column (the name
 * rule), and only `only()` is typed without its arguments.
 */
export function amountKindOfSelectExpression(
  columnText: string,
  leafType: (leaf: string) => string,
): AmountKind | undefined {
  return amountKindOf(lowerOutsideQuotes(columnText.trim()), leafType, 0);
}

function amountKindOf(
  text: string,
  leafType: (leaf: string) => string,
  depth: number,
): AmountKind | undefined {
  const expr = text.trim();
  if (expr === "" || depth > MAX_DEPTH) return undefined;
  const inner = unwrapParens(expr);
  if (inner !== undefined) return amountKindOf(inner, leafType, depth + 1);
  const leafName =
    quotedColumn(expr) ?? (IDENT_RE.test(expr) ? expr : undefined);
  if (leafName !== undefined) {
    const leaf = leafType(leafName);
    return AMOUNT_KINDS.has(leaf) ? (leaf as AmountKind) : undefined;
  }
  const call = parseCall(expr);
  if (call === undefined) return undefined;
  if (call.head === "only") return "Amount";
  const [first] = splitTopLevel(call.argsText, ",");
  const arg =
    first === undefined ? undefined : amountKindOf(first, leafType, depth + 1);
  if (arg === undefined) return undefined;
  if (SAME_KIND_AGGREGATES.has(call.head)) return arg;
  return AMOUNT_KIND_CALLS.get(call.head)?.[arg];
}

/** Whole-text literals. A NULL literal reports `str`, as unfiltered NULL cells do. */
function typeOfLiteral(expr: string): string | undefined {
  if (isQuoted(expr)) return "str";
  if (INT_RE.test(expr)) return "int";
  if (DECIMAL_RE.test(expr)) return "Decimal";
  if (DATE_RE.test(expr)) return "date";
  if (expr === "true" || expr === "false") return "bool";
  if (expr === "null") return "str";
  return undefined;
}

/** The text is exactly one quoted literal (BQL has no escape sequences). */
function isQuoted(expr: string): boolean {
  const quote = expr[0];
  if (quote !== "'" && quote !== '"') return false;
  return expr.indexOf(quote, 1) === expr.length - 1;
}

/** The text is wrapped in one balanced pair: the inside. */
function unwrapParens(expr: string): string | undefined {
  if (!expr.startsWith("(")) return undefined;
  return matchClose(expr, 0) === expr.length - 1
    ? expr.slice(1, -1)
    : undefined;
}

/** Index of the `)` closing the `(` at `open`, quote-aware, or -1. */
function matchClose(expr: string, open: number): number {
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < expr.length; i += 1) {
    const ch = expr[i] as string;
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** The text is exactly one call: its head and raw argument text. */
function parseCall(
  expr: string,
): { head: string; argsText: string } | undefined {
  const head = CALL_HEAD_RE.exec(expr);
  if (head?.[1] === undefined) return undefined;
  const open = expr.indexOf("(", head[1].length);
  const close = matchClose(expr, open);
  if (close !== expr.length - 1) return undefined;
  return { head: head[1], argsText: expr.slice(open + 1, close) };
}

function typeOfCall(
  head: string,
  argsText: string,
  leafType: (leaf: string) => string,
  depth: number,
): string | undefined {
  if (STRING_FUNCTIONS.has(head)) return "str";
  if (INT_FUNCTIONS.has(head)) return "int";
  if (BOOL_FUNCTIONS.has(head)) return "bool";
  if (DATE_FUNCTIONS.has(head)) return "date";
  if (DECIMAL_FUNCTIONS.has(head) && !NUMERIC_PRESERVING.has(head)) {
    return "Decimal";
  }
  if (NUMERIC_PRESERVING.has(head) || PASSTHROUGH_FUNCTIONS.has(head)) {
    const [first] = splitTopLevel(argsText, ",");
    if (first === undefined || first.trim() === "") return undefined;
    const arg = typeOf(first, leafType, depth + 1);
    if (NUMERIC_PRESERVING.has(head)) {
      return arg === "int" || arg === "Decimal" ? arg : undefined;
    }
    // The engine sums integers in exact decimals and answers a Decimal string,
    // so an integer `sum` is Decimal with rows and must be Decimal without
    // them (w23-routine/215); min/max/first/last keep the integer and its number.
    if (head !== SUM_HEAD) return arg;
    if (arg === "int") return "Decimal";
    // Amounts and positions sum to an Inventory.
    return arg !== undefined && AMOUNT_KINDS.has(arg) ? "Inventory" : arg;
  }
  // The position or inventory it is given, or NULL (w6/035).
  if (head === "filter_currency") {
    const [first] = splitTopLevel(argsText, ",");
    const arg =
      first === undefined ? undefined : typeOf(first, leafType, depth + 1);
    return arg === "Position" || arg === "Inventory" ? arg : undefined;
  }
  return undefined;
}

/** A top-level bool-shaped operator with operands where it needs them. */
function hasBoolShape(expr: string): boolean {
  // Masked text is length-preserving, so its indices slice the original.
  const masked = maskNested(expr);
  if (/^not(?![\w$])/.test(masked) && masked.slice(3).trim() !== "") {
    return true;
  }
  const pair = (pattern: RegExp, needRight: boolean): boolean => {
    const match = pattern.exec(masked);
    if (match?.[0] === undefined || match.index === undefined) return false;
    if (expr.slice(0, match.index).trim() === "") return false;
    return (
      !needRight || expr.slice(match.index + match[0].length).trim() !== ""
    );
  };
  return (
    BOOL_PAIR_RES.some((pattern) => pair(pattern, true)) ||
    BOOL_LEFT_RES.some((pattern) => pair(pattern, false))
  );
}

/** A top-level `+`/`-`/`*`/`/`/`%` chain folded through the tower. */
function typeOfArithmetic(
  expr: string,
  leafType: (leaf: string) => string,
  depth: number,
): string | undefined {
  for (const ops of [
    ["+", "-"],
    ["*", "/", "%"],
  ]) {
    const split = splitArithmetic(expr, ops);
    if (split === undefined) continue;
    let acc = typeOf(split.terms[0] as string, leafType, depth + 1);
    for (let i = 1; i < split.terms.length; i += 1) {
      acc = combineArithmetic(
        split.joins[i - 1] as string,
        acc,
        typeOf(split.terms[i] as string, leafType, depth + 1),
      );
      if (acc === undefined) return undefined;
    }
    return acc;
  }
  return undefined;
}

/**
 * Top-level terms and their joining operators, or `undefined` when none of
 * `ops` occurs in binary position. A `+`/`-` at the start or after another
 * operator or `(` is unary and stays with its term.
 */
function splitArithmetic(
  expr: string,
  ops: string[],
): { terms: string[]; joins: string[] } | undefined {
  const terms: string[] = [];
  const joins: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let current = "";
  let prevSigil = "";
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i] as string;
    if (quote !== undefined) {
      current += ch;
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') {
      current += ch;
      quote = ch;
      prevSigil = "q";
      continue;
    }
    DATE_AT_RE.lastIndex = i;
    const date = DATE_AT_RE.exec(expr)?.[0];
    if (date !== undefined) {
      current += date;
      prevSigil = "d";
      i += date.length - 1;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && ops.includes(ch)) {
      const unary =
        (ch === "+" || ch === "-") &&
        (prevSigil === "" || "+-*/%(".includes(prevSigil));
      if (!unary) {
        terms.push(current);
        joins.push(ch);
        current = "";
        prevSigil = ch;
        continue;
      }
    }
    current += ch;
    if (ch.trim() !== "") prevSigil = ch;
  }
  if (joins.length === 0) return undefined;
  terms.push(current);
  return { terms, joins };
}

/**
 * One tower step. Stock's rules, each probed: `/` always widens, `%` follows
 * the tower, `+` concatenates strings, date+int stays date, date−date counts
 * days. Anything else is untypable (`undefined`), never guessed.
 */
function combineArithmetic(
  op: string,
  left: string | undefined,
  right: string | undefined,
): string | undefined {
  if (left === undefined || right === undefined) return undefined;
  const numeric = (dtype: string): boolean =>
    dtype === "int" || dtype === "Decimal";
  const widen = (): string =>
    left === "Decimal" || right === "Decimal" ? "Decimal" : "int";
  // The engine does integer `+ - *` in exact decimals (a JS number loses
  // integers past 2^53), so the result is a Decimal string, not an int
  // number; only `%` keeps the integer (w23-routine/215).
  const exact = (): string => (op === "%" ? widen() : "Decimal");
  if (op === "/")
    return numeric(left) && numeric(right) ? "Decimal" : undefined;
  if (op === "*" || op === "%") {
    return numeric(left) && numeric(right) ? exact() : undefined;
  }
  if (op === "+" && left === "str" && right === "str") return "str";
  if (numeric(left) && numeric(right)) return exact();
  if (op === "+") {
    if (left === "date" && right === "int") return "date";
    if (left === "int" && right === "date") return "date";
    return undefined;
  }
  if (left === "date" && right === "int") return "date";
  if (left === "date" && right === "date") return "int";
  return undefined;
}

/** Leading unary `+`/`-`: the rest. */
function stripUnary(expr: string): string | undefined {
  if (expr.startsWith("+") || expr.startsWith("-")) return expr.slice(1);
  return undefined;
}

/** Split top-level text on a separator character, quote- and paren-aware. */
function splitTopLevel(expr: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let current = "";
  for (const ch of expr) {
    if (quote !== undefined) {
      current += ch;
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') {
      current += ch;
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

/** Blank nested parens and quoted spans (length-preserving) for scans. */
function maskNested(expr: string): string {
  let out = "";
  let depth = 0;
  let quote: string | undefined;
  for (const ch of expr) {
    if (quote !== undefined) {
      out += " ";
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') {
      out += " ";
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    if (depth > 0) {
      out += " ";
      if (ch === ")") depth -= 1;
      continue;
    }
    if (ch === ")") {
      out += " ";
      continue;
    }
    out += ch;
  }
  return out;
}
