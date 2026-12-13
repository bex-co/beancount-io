import type { QueryResult } from "@rustledger/wasm";
import { blankBlockComments, blankStringLiterals } from "./bql-guard-scans";
import {
  isIdentStart,
  isWordChar,
  NON_CALL_KEYWORDS,
  TailReader,
} from "./mixed-comparison-guard";

/**
 * `=` / `!=` on composite BQL values (w23-routine/128, extended w23-routine/152,
 * w31-routine/519, w31-routine/534).
 *
 * rustledger 0.24.0 evaluates same-type composite equality but always
 * answers it wrong: `tags = tags`, `position = position`,
 * `balance = balance`, `account_balance = account_balance`,
 * `cost(x) = cost(x)`, `units(x) = units(x)`, `convert(x, 'USD') = ...`,
 * `filter_currency(balance, 'USD') = ...`, `only('USD', balance) = ...`,
 * `meta = meta`, `entry = entry`, `weight = weight`, `price = price`,
 * `amount = amount`, `other_accounts = other_accounts`, and
 * `accounts = accounts` read constant-False (constant-True for `!=`,
 * NULL for costless `price` or missing `only`) — even `x = x` on the same
 * row — while stock beanquery refuses the comparison at compile time
 * (`operator "equal(set, set)" not supported`). Stock refuses when
 * EITHER side is composite, so the guard fires on either side too.
 * Inequalities need no guard: the engine already answers them with a
 * loud type error.
 *
 * Operand heads resolve syntactically through a single-pass bottom-up
 * parenthesis and call evaluator, which bounds the guard:
 *
 * - Bare, dotted, or parenthesized composite columns (`tags`, `links`,
 *   `position`, `balance`, `account_balance`, `meta`, `entry`, `weight`,
 *   `price`, `amount`, `other_accounts`, `accounts`) — every same-named
 *   column on every stock table carrying it is composite, verified against
 *   beanquery 0.2.0 (`weight`/`price`/`other_accounts` postings-only amounts
 *   and sets; `amount` on balances/prices; `accounts` on
 *   entries/postings/transactions; `account_balance` rustledger's inventory
 *   column). A name shadowed by an `AS <name>` alias anywhere in a `SELECT`
 *   query is skipped, since the alias may retype it; subquery aliases the
 *   guard cannot see through stay a false negative (the status quo), never a
 *   false positive.
 * - Composite-returning calls (`cost`, `value`, `units`, `convert`,
 *   `filter_currency`, `only`, `convert_amount`, `convert_position`,
 *   `convert_inventory`, `inventory_value`, `position_value`), regardless of
 *   nesting depth or enclosing grouping parens.
 * - Composite-preserving calls (`sum`, `min`, `max`, `first`, `last`, `neg`,
 *   `possign` via its first argument, and `coalesce` when any argument is
 *   composite) propagate composite classification upward to arbitrary depth,
 *   while scalar wrappers (`count`, `length`, `number`, `currency`, `empty`,
 *   `str`, `meta(key)`, ...) collapse back to non-composite.
 *
 * `open` / `close` are deliberately absent: the engine answers their
 * self-equality correctly (true), so refusing them would regress working
 * answers toward stock's capability gap. `<>` / `==` need no guard —
 * both are loud syntax errors on each side. Leading `SELECT`, `BALANCES`,
 * and `JOURNAL` statements (after whitespace and block comments) are
 * scanned; `AS` alias shadowing applies only to `SELECT`. Remove once the
 * engine refuses composite equality; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const COMPOSITE_COLUMNS = new Set([
  "tags",
  "links",
  "position",
  "balance",
  "account_balance",
  "meta",
  "entry",
  "weight",
  "price",
  "amount",
  "other_accounts",
  "accounts",
]);

const COMPOSITE_FUNCTIONS = new Set([
  "cost",
  "value",
  "units",
  "convert",
  "filter_currency",
  "only",
  "convert_amount",
  "convert_position",
  "convert_inventory",
  "inventory_value",
  "position_value",
]);

const AGGREGATE_PASSTHROUGH = new Set(["sum", "min", "max", "first", "last"]);

const ALIAS_DEF = /\bas\s+([A-Za-z_]\w*)/gi;
const QUERY_STMT = /^(select|balances|journal)\b/i;
const DOTTED_IDENT = /^(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)$/;
const PLACEHOLDER_SCAN = /__cc_(?:composite|other)(_*)__/gi;
const EQUALS = String.raw`(?:!=|(?<![<>=!])=(?!=))`;

type Frame =
  | { kind: "root" | "group"; parts: string[] }
  | { kind: "call"; fn: string; parts: string[] };

/** The query error for a composite `=` / `!=`, or `undefined`. */
export function compositeComparisonError(
  query: string,
): QueryResult | undefined {
  // String literals and block comments may compare text that names composite columns.
  const unquoted = blankStringLiterals(blankBlockComments(query));
  const stmt = QUERY_STMT.exec(unquoted.trimStart())?.[1]?.toLowerCase();
  if (stmt === undefined) return undefined;
  const shadowed =
    stmt === "select"
      ? new Set(
          [...unquoted.matchAll(ALIAS_DEF)].map((m) =>
            (m[1] as string).toLowerCase(),
          ),
        )
      : new Set<string>();

  // Pick placeholders that cannot collide with user identifiers (case-insensitively).
  let maxSuffix = -1;
  for (const m of unquoted.matchAll(PLACEHOLDER_SCAN)) {
    const len = (m[1] as string).length;
    if (len > maxSuffix) maxSuffix = len;
  }
  const suffix = maxSuffix < 0 ? "" : "_".repeat(maxSuffix + 1);
  const compositeToken = `__cc_composite${suffix}__`;
  const otherToken = `__cc_other${suffix}__`;
  const placeholders = new Set([compositeToken, otherToken]);

  const columns = [...COMPOSITE_COLUMNS].filter((c) => !shadowed.has(c));
  const col = `(?:${[compositeToken, ...columns].join("|")})`;
  const operand = String.raw`(?<![\w.])(?:[A-Za-z_]\w*\.)?${col}\b(?!\s*\()(?!\.)`;
  const compared = new RegExp(
    String.raw`${operand}\s*${EQUALS}|${EQUALS}\s*${operand}`,
    "i",
  );

  const isCompositeExpr = (expr: string): boolean => {
    const trimmed = expr.trim();
    if (trimmed === compositeToken) return true;
    if (trimmed === "" || trimmed === otherToken) return false;
    const match = DOTTED_IDENT.exec(trimmed);
    if (match === null) return false;
    const name = (match[1] as string).toLowerCase();
    return COMPOSITE_COLUMNS.has(name) && !shadowed.has(name);
  };

  const isCompositeCall = (fn: string, inner: string): boolean => {
    if (fn === "") return false;
    if (COMPOSITE_FUNCTIONS.has(fn)) return true;
    if (AGGREGATE_PASSTHROUGH.has(fn)) {
      return isCompositeExpr(inner.trim().replace(/^(?:distinct|all)\s+/i, ""));
    }
    if (fn === "neg") return isCompositeExpr(inner);
    if (fn === "possign") {
      const comma = inner.indexOf(",");
      return (
        comma !== -1 &&
        inner.indexOf(",", comma + 1) === -1 &&
        isCompositeExpr(inner.slice(0, comma))
      );
    }
    if (fn === "coalesce") {
      let start = 0;
      while (start <= inner.length) {
        const comma = inner.indexOf(",", start);
        const end = comma === -1 ? inner.length : comma;
        if (isCompositeExpr(inner.slice(start, end))) return true;
        if (comma === -1) break;
        start = comma + 1;
      }
      return false;
    }
    return false;
  };

  // Single-pass bottom-up parenthesis and call evaluator (w31-routine/534):
  // each closed group or call checks its own comparisons first and collapses
  // into a constant-size placeholder in its parent frame, keeping deeply nested
  // grouping parens and calls strictly linear in query length.
  const stack: Frame[] = [{ kind: "root", parts: [] }];
  let segStart = 0;
  for (let i = 0; i < unquoted.length; i += 1) {
    const ch = unquoted[i];
    if (ch !== "(" && ch !== ")") continue;
    const top = stack[stack.length - 1] as Frame;
    if (i > segStart) top.parts.push(unquoted.slice(segStart, i));
    segStart = i + 1;
    if (ch === "(") {
      stack.push(openParenFrame(top.parts, placeholders));
      continue;
    }
    if (stack.length === 1) {
      top.parts.push(")");
      continue;
    }
    const closed = stack.pop() as Frame;
    const parent = stack[stack.length - 1] as Frame;
    const inner = closed.parts.join("");
    if (compared.test(inner)) return compositeError();
    const isComposite =
      closed.kind === "call"
        ? isCompositeCall(closed.fn, inner)
        : isCompositeExpr(inner);
    parent.parts.push(isComposite ? ` ${compositeToken} ` : ` ${otherToken} `);
  }
  if (unquoted.length > segStart) {
    (stack[stack.length - 1] as Frame).parts.push(unquoted.slice(segStart));
  }
  for (const frame of stack) {
    if (frame.parts.length === 0) continue;
    if (compared.test(frame.parts.join(""))) return compositeError();
  }
  return undefined;
}

/** Decide whether `(` opens a function call or a grouping parenthesis frame. */
function openParenFrame(
  parentParts: string[],
  placeholders: ReadonlySet<string>,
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
  if (NON_CALL_KEYWORDS.has(lower) || placeholders.has(lower)) {
    return { kind: "group", parts: [] };
  }
  reader.truncate();
  return { kind: "call", fn: lower, parts: [] };
}

function compositeError(): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message:
          "Comparing composite BQL values (sets, positions, inventories, amounts, metadata, entries) with = or != is not supported by this query engine: it would silently answer False. Compare scalar values instead — lengths, numbers, or names — rather than the composite values.",
        code: null,
        phase: "query",
        hint: "Replace the composite comparison with scalar comparisons such as length(tags) or account names.",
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
