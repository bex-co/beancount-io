import type { QueryResult } from "@rustledger/wasm";
import { blankCommentsAndStrings } from "./bql-guard-scans";
import {
  isKeywordToken,
  lower,
  type Own,
  selectScopes,
  subqueryOf,
} from "./bql-select-scopes";
import { type Token, tokenize } from "./bql-tokens";

/**
 * The `id` column is positional on the engine, content-addressed on stock
 * (w23-routine/153, extended w31-routine/519; the upstream identity-scheme
 * half is w23-routine/blocked/022 it.983).
 *
 * rustledger 0.24.0 projects small ordinals for `id` (`0`, `1`, `2`, …
 * — one per directive, shared by a transaction's postings) while stock
 * beanquery projects stable `hash_entry` hex strings. The name is the
 * same but the identity scheme differs, so every `id`-keyed filter,
 * join, or display ported from stock silently mismatches: `WHERE id =
 * 'abc'` reads empty, `WHERE id = 3` matches an ordinal stock never
 * had, and projected ids join against nothing. Refused before the
 * query runs.
 *
 * Grouping and counting read no value, only which rows share one, and
 * there the two schemes agree (w31-routine/283, w31-routine/539): stock hashes
 * the entry with its filename and line, so each entry has its own `id`, as each
 * directive has its own ordinal. `GROUP BY id` is stock's way to get one row
 * per transaction, and the oracle (`source: w31-routine/283`) pins its rows. So
 * an `id` mention (bare or wrapped in balanced grouping parentheses) passes
 * when it is
 *
 * - a whole `GROUP BY` item (`GROUP BY id`, `GROUP BY (id)`, `GROUP BY date, (id)`),
 * - the whole argument of `count(…)`, anywhere (`count(id)`, `count((id))`), or
 * - a whole select item of a `FROM (SELECT …)` subquery (`SELECT id`,
 *   `SELECT (id)`) whose enclosing query selects no `*` and passes the same way
 *   (it may group by or count the column, or leave it alone).
 *
 * Every other mention fires — projection, comparison, `IN`, `ORDER BY`,
 * `PIVOT BY`, `HAVING`, any other function argument, an expression
 * inside `GROUP BY` — since it consumes the wrong values. The rest of
 * the rule is mention-based, which bounds the guard:
 *
 * - SELECT scopes and clause boundaries come from `selectScopes`
 *   (w31-routine/547), so `AS <clause-keyword>` aliases (`AS group`,
 *   `AS "group"`, `AS from`, …) and clause-named alias references inside
 *   `GROUP BY` / `ORDER BY` / `HAVING` / `PIVOT BY` never forge a `GROUP BY`
 *   context or clobber a genuine one.
 * - `id` as a plain-table alias (`FROM postings id … id.payee`) is
 *   stripped on `SELECT` before the scan along with its qualified refs
 *   (excluding `FROM` filter/window keywords like `NOT`, so `FROM NOT id = …`
 *   still fires), so only genuine column mentions fire; a subquery aliased
 *   `id` still fires (rare; loud beats silent). An `id(` call stays out —
 *   the engine's own syntax error is the honest report there. A qualified
 *   `p.id` fires.
 * - String literals and slash-star block comments may name `id`
 *   without meaning the column. `--` is deliberately NOT stripped: it
 *   is double negation in BQL, not a comment (w23-routine/blocked/022
 *   it.1514), so `id` beside one still fires.
 * - A name shadowed by an `AS id` alias anywhere in the query is
 *   skipped, since the alias retypes it (the 128 convention) — except
 *   the absurd `SELECT id AS id`, which leaks by construction, as does
 *   a table aliased `AS id` beside a genuine column mention.
 * - `SELECT *` carries no mention and passes. On the served path that
 *   is safe — the shell trims `*` to a set without `id` (022 it.905);
 *   the raw engine's wider `*` expansion is 022's item, not this one's.
 *   A `*` over a subquery that selects `id` fires.
 * - Leading `SELECT`, `BALANCES`, and `JOURNAL` statements (after
 *   whitespace and block comments) are scanned. `BALANCES` and `JOURNAL`
 *   have no `AS` aliases, table aliases, or `GROUP BY`/`count()` allowances,
 *   so any `id` column mention in them fires.
 *
 * Remove once the engine projects stock's hashes (or refuses `id`
 * itself); the live check in `scripts/verify-rustledger.ts` shows when.
 */
const ALIAS_DEF = /\bas\s+([A-Za-z_]\w*)/gi;
const QUERY_STMT = /^(select|balances|journal)\b/i;
const ID_MENTION = /(?<![\w.])(?:[A-Za-z_]\w*\.)?id\b(?!\s*\()(?!\.)/i;
const TABLE_ALIAS_ID =
  /\b(?:from|join)\s+(?!(?:not|open|close|clear|true|false|null)\b)[A-Za-z_]\w*\s+(?:as\s+)?id\b|\bid\s*\.\s*[A-Za-z_]\w*/gi;

/** Words that precede a grouping or subquery `(`, never a function call. */
const NON_CALL_WORDS: ReadonlySet<string> = new Set([
  "select",
  "from",
  "where",
  "group",
  "having",
  "order",
  "pivot",
  "limit",
  "distinct",
  "all",
  "by",
  "and",
  "or",
  "not",
  "in",
  "is",
  "as",
  "on",
  "between",
  "over",
]);

/** Whether `own[openIndex]` opens a function call rather than grouping parens. */
function isCallParen(own: readonly Own[], openIndex: number): boolean {
  const before = own[openIndex - 1]?.token;
  return before?.kind === "word" && !NON_CALL_WORDS.has(lower(before));
}

/** Whether `own[index]` starts a SELECT list item. */
function startsSelectItem(own: readonly Own[], index: number): boolean {
  if (index === 1) return true;
  const prev = own[index - 1];
  if (prev === undefined || prev.clause !== "select" || prev.rel !== 0) {
    return false;
  }
  if (prev.token.text === ",") return true;
  if (index !== 2) return false;
  const word = lower(prev.token);
  return word === "distinct" || word === "all";
}

/** Whether an item in `clause` ends before `entry`. */
function endsClauseItem(
  entry: Own | undefined,
  clause: Own["clause"],
): boolean {
  if (entry === undefined || entry.clause !== clause) return true;
  const { text } = entry.token;
  return entry.rel === 0 && (text === "," || text === ")" || text === ";");
}

/**
 * Whether no `id` value can reach the result: every mention is a whole
 * GROUP BY item, the whole argument of `count()`, or a whole select item of
 * a subquery whose parent passes too (each bare or wrapped in balanced
 * grouping parentheses). A shape this cannot place reads as a value, so the
 * query is refused as before.
 */
function onlyGroupsOrCounts(query: string): boolean {
  const tokens = tokenize(query);
  if (tokens === undefined) return false;
  const significant = tokens.filter((token) => token.kind !== "space");

  let depth = 0;
  for (const token of significant) {
    if (token.text === "(") depth += 1;
    else if (token.text === ")") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  if (depth !== 0) return false;

  const scopes = selectScopes(significant);
  const parsed = { scopes, significant };
  const parentOf = new Map<Own[], Own[]>();
  const inSelectScope = new Set<Token>();
  const starScopes = new Set<Own[]>();
  const selectsIdScopes: Own[][] = [];

  for (const { own } of scopes) {
    for (const entry of own) inSelectScope.add(entry.token);
    const inner = subqueryOf(parsed, own);
    if (inner !== undefined) parentOf.set(inner, own);
  }

  for (let i = 0; i < significant.length; i += 1) {
    const token = significant[i] as Token;
    if (inSelectScope.has(token)) continue;
    const next = significant[i + 1];
    if (
      token.kind === "word" &&
      lower(token) === "id" &&
      next?.text !== "(" &&
      next?.text !== "."
    ) {
      return false;
    }
  }

  for (const { own } of scopes) {
    const feedsParent = parentOf.has(own);
    let afterSemi = false;
    let selectsId = false;

    for (let i = 0; i < own.length; i += 1) {
      const { token, rel, clause } = own[i] as Own;
      if (rel === 0 && token.text === ";") {
        afterSemi = true;
        continue;
      }
      if (
        !afterSemi &&
        rel === 0 &&
        clause === "select" &&
        token.text === "*" &&
        startsSelectItem(own, i)
      ) {
        starScopes.add(own);
        continue;
      }
      const next = own[i + 1]?.token;
      if (
        token.kind !== "word" ||
        lower(token) !== "id" ||
        next?.text === "(" ||
        next?.text === "."
      ) {
        continue;
      }
      // Unwrap balanced enclosing grouping parentheses around `id`, stopping
      // before any function-call `(` (such as `count(` or `str(`).
      let lo = i;
      let hi = i;
      while (
        own[lo - 1]?.token.text === "(" &&
        own[hi + 1]?.token.text === ")" &&
        !isCallParen(own, lo - 1)
      ) {
        lo -= 1;
        hi += 1;
      }
      const outer = own[lo] as Own;
      const outerPrev = own[lo - 1];
      const outerNext = own[hi + 1];

      const counted =
        !afterSemi &&
        outerPrev?.token.text === "(" &&
        lower(own[lo - 2]?.token) === "count" &&
        own[lo - 3]?.token.text !== "." &&
        outerNext?.token.text === ")";
      if (counted) continue;

      const grouped =
        !afterSemi &&
        outer.rel === 0 &&
        outer.clause === "group" &&
        ((outerPrev?.token.text === "," &&
          outerPrev.rel === 0 &&
          outerPrev.clause === "group") ||
          (outerPrev !== undefined &&
            outerPrev.rel === 0 &&
            outerPrev.clause === "group" &&
            lower(outerPrev.token) === "by" &&
            isKeywordToken(significant, outerPrev.token) &&
            own[lo - 2]?.rel === 0 &&
            own[lo - 2]?.clause === "group" &&
            lower(own[lo - 2]?.token) === "group" &&
            isKeywordToken(significant, (own[lo - 2] as Own).token))) &&
        endsClauseItem(outerNext, "group");
      if (grouped) continue;

      if (
        !afterSemi &&
        feedsParent &&
        outer.rel === 0 &&
        outer.clause === "select" &&
        startsSelectItem(own, lo) &&
        endsClauseItem(outerNext, "select")
      ) {
        selectsId = true;
        continue;
      }

      // A qualified `p.id`, an expression, a comparison, an ordering key, …
      return false;
    }

    if (selectsId) selectsIdScopes.push(own);
  }

  for (const own of selectsIdScopes) {
    const parent = parentOf.get(own);
    if (parent === undefined || starScopes.has(parent)) return false;
  }

  return true;
}

/** The query error for an `id` column mention, or `undefined`. */
export function idColumnError(query: string): QueryResult | undefined {
  const unquoted = blankCommentsAndStrings(query);
  const stmt = QUERY_STMT.exec(unquoted.trimStart())?.[1]?.toLowerCase();
  if (stmt === undefined) return undefined;
  if (stmt === "select") {
    const shadowed = new Set(
      [...unquoted.matchAll(ALIAS_DEF)].map((m) =>
        (m[1] as string).toLowerCase(),
      ),
    );
    if (shadowed.has("id")) return undefined;
    // A table alias named `id` is not the column; strip the declaration
    // and its qualified refs so only genuine mentions fire.
    const unaliased = unquoted.replace(TABLE_ALIAS_ID, " ");
    if (!ID_MENTION.test(unaliased)) return undefined;
    if (onlyGroupsOrCounts(unaliased)) return undefined;
  } else if (!ID_MENTION.test(unquoted)) {
    return undefined;
  }
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message:
          "The `id` column is not supported by this query engine except as a GROUP BY key or inside count(): it projects positional ordinals where stock beanquery projects stable content hashes, so an `id` it returns, compares, or sorts by silently mismatches stock.",
        code: null,
        phase: "query",
        hint: "For one row per transaction, GROUP BY id instead of selecting it, and count(id) to count rows. Grouping by date, payee, or narration is no stand-in: it merges same-day transactions with the same text.",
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
