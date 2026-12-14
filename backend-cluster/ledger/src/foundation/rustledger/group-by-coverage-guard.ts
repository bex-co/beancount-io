import type { QueryResult } from "@rustledger/wasm";
import { blankCommentsAndStrings } from "./bql-guard-scans";
import {
  lower,
  type Own,
  selectItems,
  selectScopes,
  unwrapped,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * Bare non-grouped columns under `GROUP BY` (w23-routine/131, w31-routine/529,
 * w31-routine/591).
 *
 * rustledger 0.24.0 answers `SELECT account, date … GROUP BY account` with
 * each group's first-row date — silently arbitrary (the group's postings
 * span many dates) — while stock beanquery refuses (`all non-aggregates
 * must be covered by GROUP-BY clause`). The pick is row-consistent and
 * stable under ORDER BY / HAVING, so the arbitrary value propagates
 * through the whole query. When the query succeeds, return an error naming
 * the uncovered columns and the explicit `first()` spelling (which exists on
 * both sides and is byte-identical to the pick).
 *
 * The guard fires ONLY on proven bare-column violations, and abstains
 * everywhere else — a false negative keeps the status quo, never refuses
 * a working query:
 *
 * - Each `SELECT` scope (outer queries and subqueries alike) is checked
 *   independently against its own `SELECT` list and its own `GROUP BY`
 *   clause via `selectScopes`, so subqueries with inner parentheses or
 *   their own `GROUP BY` never mask uncovered columns in either scope.
 * - Only bare-column items can fire (single identifier, optionally
 *   dotted, after AS-alias, DISTINCT/ALL, and balanced outer grouping
 *   parentheses stripping). Aggregates, constants (`NULL`, `TRUE`, `FALSE`,
 *   numbers, strings), and every other expression shape (including
 *   compound expressions like `(a) + (b)`) abstain. In particular
 *   `length(account)` stays working: deterministic and benign.
 * - `GROUP BY` keys resolve as rustledger 0.24.0 evaluates them:
 *   - An unparenthesized integer ordinal (`1`, `2`, …) covers only that
 *     1-based `SELECT` item (`(1)` is the constant `1`, not ordinal 1).
 *   - An unparenthesized single identifier (`name`) binds to the last
 *     `SELECT` item declaring an explicit `AS name` alias when one exists —
 *     shadowing any bare column of the same name and any earlier duplicate
 *     `AS name` item — and otherwise covers the underlying column `name`.
 *   - A parenthesized identifier (`(col)`) or dotted name (`table.col`)
 *     never binds to an explicit `AS` alias in rustledger; it always covers
 *     the underlying column (dotted names match liberally on either side).
 * - Constants, ORDER BY, HAVING, and `*` are unchecked even though stock is
 *   stricter there: constants and key filters are harmless, ORDER BY picks
 *   are deterministic, and the engine already refuses bare HAVING refs,
 *   stars, and bad ordinals loudly (all verified live).
 *
 * Remove once the engine validates GROUP-BY coverage; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const GROUP_BY = /\bgroup\s+by\b/i;
const IDENTIFIER = /^[A-Za-z_]\w*$/;
const CONSTANT_WORDS: ReadonlySet<string> = new Set(["null", "true", "false"]);

/** The query error for uncovered bare GROUP-BY columns, or `undefined`. */
export function groupByCoverageError(query: string): QueryResult | undefined {
  if (!/\bgroup\b/i.test(query)) return undefined;
  // Literals and block comments may narrate grouping queries.
  const unquoted = blankCommentsAndStrings(query);
  if (!GROUP_BY.test(unquoted)) return undefined;
  // Strip only block comments before tokenizing so quoted aliases (`AS "date"`)
  // remain visible to `selectItems` / `aliasName` even on raw unnormalized SQL.
  const tokens = tokenize(stripBlockComments(query));
  if (tokens === undefined) return undefined;
  const significant = tokens.filter((token) => token.kind !== "space");
  for (const { own } of selectScopes(significant)) {
    const keys = scopeGroupKeys(own);
    if (keys === undefined) continue;
    const uncovered = uncoveredColumns(own, keys);
    if (uncovered.length > 0) return refusal(uncovered);
  }
  return undefined;
}

/**
 * Strip closed block comments outside string literals in one linear pass,
 * leaving quoted strings intact for `tokenize` (which lexes strings itself).
 */
function stripBlockComments(query: string): string {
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
      if (close === -1) break;
      out += `${query.slice(copied, at)} `;
      copied = close + 2;
      at = close + 1;
    }
  }
  return copied === 0 ? query : out + query.slice(copied);
}

/**
 * The raw comma-separated `GROUP BY` key token lists of one `SELECT` scope,
 * or `undefined` when this scope has no `GROUP BY` clause. Keys run to the
 * next clause (`HAVING`, `ORDER BY`, `PIVOT BY`, `LIMIT`), `OFFSET`, `;`, or
 * the end of the scope.
 */
function scopeGroupKeys(own: Own[]): Own[][] | undefined {
  const keys: Own[][] = [];
  let current: Own[] | undefined;
  for (let i = 0; i < own.length; i += 1) {
    const entry = own[i] as Own;
    if (entry.clause !== "group") {
      if (current !== undefined) {
        keys.push(current);
        current = undefined;
      }
      continue;
    }
    const word = entry.rel === 0 ? lower(entry.token) : "";
    const isGroupBy = word === "group" && lower(own[i + 1]?.token) === "by";
    if (current === undefined) {
      if (isGroupBy) {
        current = [];
        i += 1;
      }
      continue;
    }
    if (entry.rel === 0 && (entry.token.text === ";" || word === "offset")) {
      keys.push(current);
      current = undefined;
      continue;
    }
    if (isGroupBy) {
      keys.push(current);
      current = [];
      i += 1;
      continue;
    }
    if (entry.rel === 0 && entry.token.text === ",") {
      keys.push(current);
      current = [];
      continue;
    }
    current.push(entry);
  }
  if (current !== undefined) keys.push(current);
  return keys.length === 0 ? undefined : keys;
}

/** The uncovered bare column names of one grouped `SELECT` scope. */
function uncoveredColumns(own: Own[], rawKeys: Own[][]): string[] {
  const items = selectItems(own);
  // Explicit `AS` aliases take precedence over underlying column names for
  // unparenthesized single-identifier `GROUP BY` keys; duplicate aliases
  // resolve to the last declaring item (verified on both rustledger 0.24.0
  // and stock beanquery 0.2.0).
  const aliasTarget = new Map<string, number>();
  for (let index = 0; index < items.length; index += 1) {
    const alias = items[index]?.alias;
    if (alias !== undefined) aliasTarget.set(alias, index);
  }

  const coveredIndices = new Set<number>();
  const columnNames = new Set<string>();
  for (const key of rawKeys) {
    if (key.length === 0) continue;
    // Only an unparenthesized integer is a 1-based SELECT ordinal; `(1)` is
    // the constant expression `1` in both stock beanquery and rustledger.
    if (key.length === 1 && /^\d+$/.test((key[0] as Own).token.text)) {
      coveredIndices.add(Number.parseInt((key[0] as Own).token.text, 10) - 1);
      continue;
    }
    const column = bareColumn(key);
    if (column === undefined) continue;
    // Only an unparenthesized single identifier binds to an explicit `AS`
    // alias in rustledger 0.24.0; parenthesized `(col)` and dotted `table.col`
    // keys always resolve to the underlying column instead.
    if (key.length === 1) {
      const aliased = aliasTarget.get(column.lastLower);
      if (aliased !== undefined) {
        coveredIndices.add(aliased);
        continue;
      }
    }
    columnNames.add(column.fullLower);
    columnNames.add(column.lastLower);
  }

  const uncovered: string[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index] as (typeof items)[number];
    const column = bareColumn(item.expr);
    if (column === undefined) continue;
    const covered =
      coveredIndices.has(index) ||
      columnNames.has(column.fullLower) ||
      columnNames.has(column.lastLower);
    if (!covered) uncovered.push(column.display);
  }
  return uncovered;
}

type BareColumn = { display: string; fullLower: string; lastLower: string };

/**
 * If `expr` (after unwrapping balanced outer grouping parentheses) is a bare
 * column reference (`col` or `table.col`, excluding `NULL`/`TRUE`/`FALSE`),
 * returns its display spelling and lowercased full and last-segment names.
 */
function bareColumn(expr: Own[]): BareColumn | undefined {
  const inner = unwrapped(expr);
  if (inner.length === 1) {
    const token = (inner[0] as Own).token;
    if (token.kind !== "word" || !IDENTIFIER.test(token.text)) return undefined;
    const low = token.text.toLowerCase();
    if (CONSTANT_WORDS.has(low)) return undefined;
    return { display: token.text, fullLower: low, lastLower: low };
  }
  if (inner.length === 3) {
    const table = (inner[0] as Own).token;
    const dot = (inner[1] as Own).token;
    const col = (inner[2] as Own).token;
    if (
      table.kind !== "word" ||
      !IDENTIFIER.test(table.text) ||
      dot.text !== "." ||
      col.kind !== "word" ||
      !IDENTIFIER.test(col.text)
    ) {
      return undefined;
    }
    const display = `${table.text}.${col.text}`;
    return {
      display,
      fullLower: display.toLowerCase(),
      lastLower: col.text.toLowerCase(),
    };
  }
  return undefined;
}

function refusal(exprs: string[]): QueryResult {
  const names = exprs.map((expr) => `"${expr}"`).join(", ");
  const firsts = exprs.map((expr) => `first(${expr})`).join(", ");
  const plural = exprs.length > 1;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `Bare column${plural ? "s" : ""} ${names} ${plural ? "are" : "is"} not grouped and not aggregated: this query engine would silently report each group's first-row value. Add ${names} to GROUP BY, aggregate it, or name the pick explicitly with ${firsts}.`,
        code: null,
        phase: "query",
        hint: `Group by ${names}, aggregate it, or wrap it in first().`,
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
