import { isParenthesizedSelect, type Token, tokenize } from "./bql-tokens";

/**
 * BQL `BALANCES [AT <fn>] [FROM <from>] WHERE <where>` expanded to stock's
 * postings `SELECT` before `SELECT`-scoped stock rewrites run (w31-routine/598).
 *
 * Stock beanquery 0.2.0 (`transform_balances`) expands
 * `BALANCES [AT <fn>] [FROM <from>] [WHERE <where>]` into:
 *
 *   SELECT account, sum(<fn>(position))
 *   [FROM <from>]
 *   [WHERE <where>]
 *   GROUP BY account, account_sortkey(account)
 *   ORDER BY account_sortkey(account)
 *
 * so `WHERE` filters postings before grouping by account. rustledger 0.24.0
 * instead evaluates `BALANCES`'s `WHERE` over its post-aggregation
 * `(account, balance)` subquery result, so every postings column other than
 * `account` crashes with `column '<col>' not found in subquery result` (and
 * metadata calls like `entry_meta(...)` silently read NULL and drop every
 * row). Separately, `SELECT`-scoped rewriters (`cost-label-column.ts`,
 * `parent-leaf-functions.ts`, `stock-only.ts`, `stock-findfirst.ts`,
 * `stock-date-fields.ts`, …) skip `BALANCES` altogether.
 *
 * Expanding `BALANCES … WHERE …` here to:
 *
 *   SELECT account, sum(<fn>(position)) AS balance [FROM <from>] WHERE <where> GROUP BY account
 *
 * (or `sum(position)` when `AT` is absent) lets rustledger filter postings
 * before aggregation and lets every `SELECT`-scoped stock rewriter process the
 * `WHERE` clause, while keeping `["account", "balance"]` headers and
 * `withStockBalancesOrder` account-type row ordering on the original query.
 *
 * Left untouched (so existing guards and the engine's own `BALANCES` path
 * handle them as before):
 * - any `BALANCES` without a depth-0 `WHERE` clause (`BALANCES`,
 *   `BALANCES AT cost`, `BALANCES FROM …`);
 * - any unsupported or malformed `AT` (`AT value`, `AT convert`, `AT 123`,
 *   trailing `AT …`), already refused by `atValueError` or the engine;
 * - table-only `FROM` shapes that `BALANCES` rejects (`#table`, `(SELECT …)`);
 * - trailing `SELECT`-only clauses (`LIMIT`, `ORDER BY`, `GROUP BY`, `HAVING`,
 *   `PIVOT BY`, `UNION`/`INTERSECT`/`EXCEPT`, duplicate `FROM`/`WHERE`),
 *   multi-statement `; …`, empty clauses, or unbalanced delimiters.
 *
 * Remove once raw `@rustledger/wasm` evaluates `BALANCES … WHERE …` over
 * postings; `verify:rustledger` checks the raw engine and fails when it does.
 */

const LEADING_BALANCES = /^\s*balances\b/i;
const HAS_WHERE = /\bwhere\b/i;

/** Depth-0 clause keywords forbidden inside `BALANCES`'s `FROM` or `WHERE`. */
const FORBIDDEN_CLAUSE_WORDS: ReadonlySet<string> = new Set([
  "from",
  "where",
  "group",
  "having",
  "order",
  "pivot",
  "limit",
  "union",
  "intersect",
  "except",
]);

/**
 * Rewrites a `BALANCES [AT units|cost] [FROM <from>] WHERE <where> [;]`
 * statement to its stock postings `SELECT … GROUP BY account` equivalent, or
 * returns `query` unchanged when it is not a well-formed `BALANCES … WHERE …`.
 */
export function withStockBalancesWhere(query: string): string {
  if (!LEADING_BALANCES.test(query) || !HAS_WHERE.test(query)) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");

  const head = significant[0];
  if (head?.kind !== "word" || head.text.toLowerCase() !== "balances") {
    return query;
  }

  let cursor = 1;
  let summaryFn: "units" | "cost" | undefined;
  if (
    significant[cursor]?.kind === "word" &&
    significant[cursor]?.text.toLowerCase() === "at"
  ) {
    const fnToken = significant[cursor + 1];
    if (fnToken?.kind !== "word") return query;
    const fnLower = fnToken.text.toLowerCase();
    if (fnLower !== "units" && fnLower !== "cost") return query;
    summaryFn = fnLower;
    cursor += 2;
  }

  let fromClause = "";
  if (
    significant[cursor]?.kind === "word" &&
    significant[cursor]?.text.toLowerCase() === "from"
  ) {
    const fromStart = cursor + 1;
    const whereAt = findClauseEnd(
      significant,
      fromStart,
      significant.length,
      true,
    );
    if (whereAt === -1) return query;
    const fromTokens = significant.slice(fromStart, whereAt);
    if (fromTokens.length === 0) return query;
    const firstFrom = fromTokens[0] as Token;
    if (
      firstFrom.text === "#" ||
      isParenthesizedSelect(significant, fromStart)
    ) {
      return query;
    }
    const lastFrom = fromTokens[fromTokens.length - 1] as Token;
    const rawFrom = query.slice(firstFrom.start, lastFrom.end);
    // `BALANCES FROM` takes only a postings window or entry-filter expression
    // (never a table name). In `SELECT`, a single bare word after `FROM`
    // resolves as a table name (`accounts`, `prices`, `balances`, `entries`,
    // `postings`, `TRUE`, `payee`, …), so parenthesizing keeps it in the
    // postings entry-filter grammar.
    fromClause =
      fromTokens.length === 1 && firstFrom.kind === "word"
        ? ` FROM (${rawFrom})`
        : ` FROM ${rawFrom}`;
    cursor = whereAt;
  }

  if (
    significant[cursor]?.kind !== "word" ||
    significant[cursor]?.text.toLowerCase() !== "where"
  ) {
    return query;
  }

  const whereStart = cursor + 1;
  let whereEnd = significant.length;
  if (significant[whereEnd - 1]?.text === ";") {
    whereEnd -= 1;
  }
  if (whereStart >= whereEnd) return query;
  if (findClauseEnd(significant, whereStart, whereEnd, false) !== whereEnd) {
    return query;
  }

  const whereFirst = significant[whereStart] as Token;
  const whereLast = significant[whereEnd - 1] as Token;
  const whereSlice = query.slice(whereFirst.start, whereLast.end);
  const positionExpr =
    summaryFn === undefined ? "position" : `${summaryFn}(position)`;
  return `SELECT account, sum(${positionExpr}) AS balance${fromClause} WHERE ${whereSlice} GROUP BY account`;
}

/**
 * Scans `significant[start..end)` ensuring balanced `()` / `[]`, no depth-0
 * `;`, and no forbidden depth-0 clause keywords. When `stopAtWhere` is true,
 * returns the index of the first depth-0 `WHERE` keyword (or `-1` if absent or
 * invalid). Otherwise returns `end` when valid, or `-1` when invalid.
 */
function findClauseEnd(
  significant: readonly Token[],
  start: number,
  end: number,
  stopAtWhere: boolean,
): number {
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = start; i < end; i += 1) {
    const tok = significant[i] as Token;
    if (tok.text === "(") {
      parenDepth += 1;
      continue;
    }
    if (tok.text === ")") {
      if (parenDepth === 0) return -1;
      parenDepth -= 1;
      continue;
    }
    if (tok.text === "[") {
      bracketDepth += 1;
      continue;
    }
    if (tok.text === "]") {
      if (bracketDepth === 0) return -1;
      bracketDepth -= 1;
      continue;
    }
    if (parenDepth !== 0 || bracketDepth !== 0) continue;
    if (tok.text === ";") return -1;
    if (tok.kind === "word" && significant[i - 1]?.text !== ".") {
      const lower = tok.text.toLowerCase();
      if (stopAtWhere && lower === "where") return i;
      if (FORBIDDEN_CLAUSE_WORDS.has(lower)) return -1;
    }
  }
  if (parenDepth !== 0 || bracketDepth !== 0) return -1;
  return stopAtWhere ? -1 : end;
}
