import type { QueryResult } from "@rustledger/wasm";
import { blankBlockComments, blankStringLiterals } from "./bql-guard-scans";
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
 * there the two schemes agree (w31-routine/283): stock hashes the entry with its
 * filename and line, so each entry has its own `id`, as each directive
 * has its own ordinal. `GROUP BY id` is stock's way to get one row per
 * transaction, and the oracle (`source: w31-routine/283`) pins its rows. So an
 * `id` mention passes when it is
 *
 * - a whole `GROUP BY` item (`GROUP BY id`, `GROUP BY date, id`),
 * - the whole argument of `count(…)`, anywhere, or
 * - a whole select item of a `FROM (SELECT …)` subquery whose enclosing
 *   query selects no `*` and passes the same way (it may group by or
 *   count the column, or leave it alone).
 *
 * Every other mention fires — projection, comparison, `IN`, `ORDER BY`,
 * `PIVOT BY`, `HAVING`, any other function argument, an expression
 * inside `GROUP BY` — since it consumes the wrong values. The rest of
 * the rule is mention-based, which bounds the guard:
 *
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
/** The keywords that start a clause of a SELECT, and so end an item. */
const CLAUSES: ReadonlySet<string> = new Set([
  "select",
  "from",
  "where",
  "group",
  "having",
  "order",
  "pivot",
  "limit",
]);

/** One SELECT: the top-level statement or a parenthesized subquery. */
type Scope = {
  parent: Scope | undefined;
  /** Opened by `FROM (SELECT …`: its columns are the parent's rows. */
  feedsParent: boolean;
  /** The clause keyword last seen at this SELECT's own level. */
  clause: string;
  /** A `*` select item, which would project a subquery's `id`. */
  star: boolean;
  /** An `id` mention whose value reaches this SELECT's result. */
  readsValue: boolean;
  /** A bare `id` select item, harmless while the parent only groups or counts. */
  selectsId: boolean;
};

const word = (token: Token | undefined): string | undefined =>
  token?.kind === "word" ? token.text.toLowerCase() : undefined;

/** Whether `token` ends a GROUP BY or select item (or the query). */
function endsItem(token: Token | undefined): boolean {
  if (token === undefined) return true;
  if (token.text === "," || token.text === ")" || token.text === ";")
    return true;
  return CLAUSES.has(word(token) ?? "");
}

/**
 * Whether no `id` value can reach the result: every mention is a whole
 * GROUP BY item, the whole argument of `count()`, or a whole select item of
 * a subquery whose parent passes too. A shape this cannot place reads as a
 * value, so the query is refused as before.
 */
function onlyGroupsOrCounts(query: string): boolean {
  const tokens = tokenize(query);
  if (tokens === undefined) return false;
  const significant = tokens.filter((token) => token.kind !== "space");
  const scopes: Scope[] = [];
  // The open parentheses, innermost last; `undefined` for one that is not a
  // subquery (a call, a list, a grouping).
  const frames: Array<Scope | undefined> = [];
  const openScope = (parent: Scope | undefined, feedsParent: boolean) => {
    const scope: Scope = {
      parent,
      feedsParent,
      clause: "select",
      star: false,
      readsValue: false,
      selectsId: false,
    };
    scopes.push(scope);
    return scope;
  };
  let root: Scope | undefined;
  const innermost = (): Scope | undefined => {
    for (let i = frames.length - 1; i >= 0; i -= 1) {
      if (frames[i] !== undefined) return frames[i];
    }
    return root;
  };
  for (let i = 0; i < significant.length; i += 1) {
    const token = significant[i] as Token;
    const prev = significant[i - 1];
    const next = significant[i + 1];
    const name = word(token);
    // The SELECT whose own level this token is on, if it is on one.
    const own = frames.length === 0 ? root : frames[frames.length - 1];
    if (token.text === "(") {
      frames.push(
        word(next) === "select"
          ? openScope(innermost(), word(prev) === "from")
          : undefined,
      );
      continue;
    }
    if (token.text === ")") {
      if (frames.length === 0) return false;
      frames.pop();
      continue;
    }
    if (name === "select" && own === undefined && frames.length === 0) {
      root = openScope(undefined, false);
      continue;
    }
    if (own !== undefined && name !== undefined && CLAUSES.has(name)) {
      own.clause = name;
      continue;
    }
    const itemStart =
      prev?.text === "," || ["select", "distinct"].includes(word(prev) ?? "");
    if (token.text === "*") {
      if (own?.clause === "select" && itemStart) own.star = true;
      continue;
    }
    if (name !== "id" || next?.text === "(" || next?.text === ".") continue;
    const scope = innermost();
    if (scope === undefined) return false;
    const counted =
      prev?.text === "(" &&
      word(significant[i - 2]) === "count" &&
      next?.text === ")";
    if (counted) continue;
    const grouped =
      own?.clause === "group" &&
      (word(prev) === "by" || prev?.text === ",") &&
      endsItem(next);
    if (grouped) continue;
    if (
      own?.clause === "select" &&
      own.feedsParent &&
      itemStart &&
      endsItem(next)
    ) {
      own.selectsId = true;
      continue;
    }
    // A qualified `p.id`, an expression, a comparison, an ordering key, …
    scope.readsValue = true;
  }
  if (frames.length > 0) return false;
  const passes = (scope: Scope): boolean => {
    if (scope.readsValue) return false;
    if (!scope.selectsId) return true;
    const parent = scope.parent;
    return parent !== undefined && !parent.star && passes(parent);
  };
  return scopes.every(passes);
}

/** The query error for an `id` column mention, or `undefined`. */
export function idColumnError(query: string): QueryResult | undefined {
  const unquoted = blankStringLiterals(blankBlockComments(query));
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
