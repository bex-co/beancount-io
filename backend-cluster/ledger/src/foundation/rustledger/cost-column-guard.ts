import type { QueryResult } from "@rustledger/wasm";
import {
  aliasName,
  fromAt,
  isCallParen,
  isFromSubquery,
  isKeywordToken,
  lower,
  type Own,
  readsClauseAlias,
  selectScopes,
} from "./bql-select-scopes";
import { type Token, tokenize } from "./bql-tokens";

/**
 * The bare `cost` column (w31-routine/163).
 *
 * Stock beanquery 0.2.0 has no `cost` column. rustledger 0.24.0 has one, and
 * on a reduction it reads the lot's cost without its sign: `-2 VTI {100.00
 * USD}` reads `200.00 USD` where `cost(position)` and `weight` read `-200.00
 * USD`, and a short opening does the same. So `sum(cost)` adds every sale to
 * the cost basis instead of taking it off. Refused before the query runs,
 * naming `cost(position)`. Not a rewrite to `cost(position)`: that call reads
 * a posting held without cost as its units, where the column reads NULL, so
 * `WHERE cost IS NOT NULL` or `count(cost)` would silently change meaning,
 * and the engine has no expression that is signed and NULL in the same rows.
 *
 * Which `cost` words are the column, on the engine text (the case fold has
 * run, and the engine resolves column names exactly, so only the lowercase
 * spelling reaches it):
 *
 * - A call (`cost(position)`, `cost(sum(position))`), an alias declaration
 *   (`number * cost_number AS cost`), the `AT cost` of `BALANCES` and
 *   `JOURNAL`, an attribute (`position.cost`), a longer name (`cost_number`),
 *   and string literals and slash-star block comments are not.
 * - In `GROUP BY`, `ORDER BY`, `HAVING` and `PIVOT BY`, a query that declares
 *   `AS cost` (case-insensitively: `AS cost`, `AS COST`, `AS Cost`, …) reads
 *   its alias only where the engine resolves SELECT aliases (`readsClauseAlias`,
 *   w31-routine/611): a standalone bare `GROUP BY` or `PIVOT BY` key, a
 *   standalone bare or parenthesized `ORDER BY` key (with optional `ASC`/`DESC`),
 *   or a `HAVING` reference outside any function call. Compound `GROUP BY` /
 *   `ORDER BY` / `PIVOT BY` expressions (`GROUP BY payee, number(cost)`,
 *   `GROUP BY (cost)`, `ORDER BY number(cost)`, `ORDER BY sum(cost)`, …),
 *   function arguments in `HAVING` (`HAVING number(sum(cost)) = 700`), and any
 *   mention in `SELECT` or `WHERE` still read the raw postings `cost` column
 *   and are refused.
 * - A query that reads `FROM (SELECT …)` reads the subquery's columns, and a
 *   subquery can only output `cost` by naming it. The subquery's own words
 *   are judged in their own scope.
 * - SELECT scopes and clause boundaries come from `selectScopes`
 *   (w31-routine/547), so `AS <clause-keyword>` aliases (`AS group`,
 *   `AS "group"`, `AS from`, …) and clause-named alias references inside
 *   `GROUP BY` / `ORDER BY` / `HAVING` / `PIVOT BY` never forge or clobber a
 *   clause or subquery scope.
 *
 * Remove once the engine signs the column (or drops it); the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */

/** The query error for a bare `cost` column, or `undefined`. */
export function costColumnError(query: string): QueryResult | undefined {
  if (!mentionsCostColumn(query)) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message:
          "The `cost` column is not supported by this query engine: on a sale or short it reads the lot's cost without its minus sign (-2 VTI {100.00 USD} reads 200.00 USD), so sum(cost) adds sales to the cost basis. Stock beanquery has no cost column either. Use cost(position) for a posting's signed cost (a posting held without cost reads its units, so add WHERE cost_number IS NOT NULL to keep only lots), or number * cost_number for the signed cost number.",
        code: null,
        phase: "query",
        hint: "Replace `cost` with `cost(position)`, and add WHERE cost_number IS NOT NULL to keep only postings held at cost.",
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
 * `query` with `/* … *\/` block comments outside `'…'` / `"…"` literals
 * replaced by `" "` in one linear pass (no backslash escapes inside literals;
 * an unclosed `/*` runs to EOF).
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
      out += `${query.slice(copied, at)} `;
      if (close === -1) return out;
      copied = close + 2;
      at = close + 1;
    }
  }
  return copied === 0 ? query : out + query.slice(copied);
}

function mentionsCostColumn(query: string): boolean {
  if (!/\bcost\b/.test(query)) return false;
  const tokens = tokenize(stripBlockComments(query));
  if (tokens === undefined) return false;
  const significant = tokens.filter((token) => token.kind !== "space");
  const scopes = selectScopes(significant);
  const inSelectScope = new Set<Token>();

  for (const { own } of scopes) {
    for (const entry of own) inSelectScope.add(entry.token);
    if (scopeMentionsCostColumn(own, significant)) return true;
  }

  // Non-SELECT statements (`BALANCES`, `JOURNAL`, …) have no aliases or
  // subqueries; only `AT cost`, attributes, table sigils, and `cost(…)` skip.
  for (let i = 0; i < significant.length; i += 1) {
    const token = significant[i] as Token;
    if (inSelectScope.has(token)) continue;
    if (token.kind !== "word" || token.text !== "cost") continue;
    const prev = significant[i - 1];
    const next = significant[i + 1];
    if (
      prev?.text === "." ||
      prev?.text === "#" ||
      lower(prev) === "at" ||
      next?.text === "("
    ) {
      continue;
    }
    return true;
  }
  return false;
}

function scopeMentionsCostColumn(own: Own[], significant: Token[]): boolean {
  const from = fromAt(own);
  const readsSubquery = from !== -1 && isFromSubquery(own, from, significant);
  let hasCostAlias = false;
  let afterSemi = false;
  const callParens: boolean[] = [];
  let callDepth = 0;
  const mentions: Array<{ readsAlias: boolean; afterSemi: boolean }> = [];

  for (let i = 0; i < own.length; i += 1) {
    const entry = own[i] as Own;
    const { token, rel, clause } = entry;
    if (rel === 0 && token.text === ";") {
      afterSemi = true;
      continue;
    }
    if (token.text === "(") {
      const isCall = isCallParen(own, i);
      callParens.push(isCall);
      if (isCall) callDepth += 1;
      continue;
    }
    if (token.text === ")") {
      if (callParens.pop() === true) callDepth -= 1;
      continue;
    }
    const prev = own[i - 1]?.token;
    const next = own[i + 1]?.token;
    if (
      !afterSemi &&
      prev !== undefined &&
      lower(prev) === "as" &&
      isKeywordToken(significant, prev)
    ) {
      if (rel === 0 && clause === "select" && aliasName(token) === "cost") {
        hasCostAlias = true;
      }
      continue;
    }
    if (token.kind !== "word" || token.text !== "cost") continue;
    if (prev?.text === "." || prev?.text === "#" || next?.text === "(") {
      continue;
    }
    if (afterSemi && lower(prev) === "at") continue;
    mentions.push({
      readsAlias: readsClauseAlias(own, i, entry, callDepth, significant),
      afterSemi,
    });
  }

  return mentions.some(
    (mention) =>
      mention.afterSemi ||
      (!readsSubquery && !(mention.readsAlias && hasCostAlias)),
  );
}
