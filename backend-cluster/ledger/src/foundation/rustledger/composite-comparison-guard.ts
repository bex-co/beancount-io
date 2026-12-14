import type { QueryResult } from "@rustledger/wasm";
import { blankCommentsAndStrings, stripBlockComments } from "./bql-guard-scans";
import { maskShadowedAliases } from "./bql-select-scopes";
import {
  scanCallAndGroupFrames,
  uniquePlaceholderSuffix,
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
 *   column). `AS <name>` alias shadowing is scoped per `SELECT` and per clause
 *   (w31-routine/612): in `SELECT`, `FROM`, and `WHERE`, aliases declared in
 *   that same `SELECT` list never shadow base columns; only outer queries over
 *   a `FROM (SELECT …)` subquery projecting a non-identity `AS <name>` alias,
 *   and post-SELECT alias positions where `@rustledger/wasm` binds the alias
 *   (`GROUP BY` / `PIVOT BY` standalone keys, `ORDER BY` standalone keys, and
 *   `HAVING` references outside function calls), skip the shadowed column.
 *   Subquery aliases the guard cannot see through stay a false negative (the
 *   status quo), never a false positive.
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

const COMPOSITE_COLUMN_NAMES = [...COMPOSITE_COLUMNS].join("|");
const QUERY_STMT = /^(select|balances|journal)\b/i;
const DOTTED_IDENT = /^(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)$/;
const PLACEHOLDER_SCAN = /__cc_(?:composite|other)(_*)__/gi;
const EQUALS = String.raw`(?:!=|(?<![<>=!])=(?!=))`;

/** The query error for a composite `=` / `!=`, or `undefined`. */
export function compositeComparisonError(
  query: string,
): QueryResult | undefined {
  // Strip block comments first so leading statement detection and quoted
  // aliases (`AS "tags"`) stay intact before string literals are blanked.
  const cleaned = stripBlockComments(query);
  const stmt = QUERY_STMT.exec(cleaned.trimStart())?.[1]?.toLowerCase();
  if (stmt === undefined) return undefined;

  // Pick placeholders that cannot collide with user identifiers (case-insensitively).
  const suffix = uniquePlaceholderSuffix(cleaned, PLACEHOLDER_SCAN);
  const compositeToken = `__cc_composite${suffix}__`;
  const otherToken = `__cc_other${suffix}__`;
  const placeholders = new Set([compositeToken, otherToken]);

  const unquoted = blankCommentsAndStrings(
    stmt === "select"
      ? maskShadowedAliases(cleaned, COMPOSITE_COLUMNS, otherToken)
      : cleaned,
  );

  const col = `(?:${compositeToken}|${COMPOSITE_COLUMN_NAMES})`;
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
    return COMPOSITE_COLUMNS.has((match[1] as string).toLowerCase());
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
  return scanCallAndGroupFrames(unquoted, placeholders, {
    scan: (frameText) =>
      compared.test(frameText) ? compositeError() : undefined,
    collapseCall: (fn, inner) =>
      isCompositeCall(fn, inner) ? ` ${compositeToken} ` : ` ${otherToken} `,
    collapseGroup: (inner) =>
      isCompositeExpr(inner) ? ` ${compositeToken} ` : ` ${otherToken} `,
  });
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
