import type { QueryResult } from "@rustledger/wasm";
import { tokenize } from "./bql-tokens";
import {
  applyEdits,
  columnName,
  declaresAlias,
  type Edit,
  isMention,
  keepsRows,
  lengthAt,
  lower,
  type Own,
  ordersByOrdinal,
  plainItemAt,
  postingRowsOf,
  type Query,
  readsAlias,
  selectItems,
  selectScopes,
  starItem,
  subqueryOf,
} from "./bql-select-scopes";
import { idPattern, type RepeatedAccounts } from "./stock-other-accounts";

/**
 * BQL `accounts` on the default postings table read as stock reads it
 * (w31-routine/352).
 *
 * Stock beanquery 0.2.0 gives each posting its transaction's accounts, each
 * once (`getters.get_entry_accounts`, a set). rustledger 0.24.0 does the same
 * on `FROM #postings` and `#entries`, but on the default table (no `FROM`, or
 * a `FROM` filter) keeps one member per posting, the defect w31-routine/304 found in
 * `other_accounts`. So whenever a transaction names one account on two or
 * more postings (a buy and its cash in one brokerage account, a sale booked
 * against two lots, a payment split over two cash postings), every posting of
 * it lists that account twice, and `length(accounts)` counts the postings
 * where stock counts the accounts. A membership test is unaffected.
 *
 * The engine's list holds every account of the transaction, so a cell reads
 * stock's set once its repeats are dropped. Only `length()` needs the
 * transaction, through its postings `id`, which is its index in
 * `ledger.getDirectives()` (`repeatedAccountsOf` in `stock-other-accounts.ts`). When some transaction
 * names an account twice, a SELECT over the default table is answered as
 * stock:
 *
 * - `<x> IN accounts`, `NOT IN`, and boolean/nullness filter checks
 *   (`FROM accounts AND …`, `WHERE accounts IS NOT NULL`) run as written:
 *   membership, emptiness, and nullness agree whether accounts repeat or not.
 * - `length(accounts)` runs as `int(length(accounts) - …)`, less the repeats
 *   of each of those transactions, matched by its id with one regex over
 *   `str(id)` ({@link idPattern}).
 * - A plain `accounts` column of the outermost SELECT, aliased or not, with no
 *   `GROUP BY`, `HAVING`, `PIVOT BY` or aggregate, lists each member once, in
 *   name order. Under `DISTINCT`, the rows that then read alike are kept
 *   once, the first, as stock keeps them, and a `LIMIT` counts the rows after
 *   that (the engine's own `LIMIT` would count the rows that differed only by
 *   a repeat). A subquery's plain column passes through when the enclosing
 *   query neither reads it nor selects `*`.
 * - Every other read (`joinstr(…)`, `findfirst(…, accounts)`, `ORDER BY` on
 *   it, an alias or ordinal of the plain column read elsewhere, `DISTINCT` in
 *   a subquery, the column read through a subquery, …) would be evaluated
 *   over the engine's list, so it is refused before the query runs
 *   ({@link postingAccountsError}), naming the forms that work and
 *   `FROM #postings`, which lists each account once. Stock 0.2.0 fails on
 *   `length()`, `joinstr()` and `findfirst()` of the column (its type,
 *   `typing.Set[str]`, has no `__mro__` for its function lookup); `length()`
 *   reads the set's size here, as the engine reads it on every other ledger.
 *   `GROUP BY accounts` is refused on every ledger
 *   (`inventory-group-by-guard.ts`).
 *
 * `FROM #postings`, `#entries` and the other tables are left as written, and
 * so is a ledger whose transactions name each account once. The rewrite runs
 * after the guards, so they read the query as written, and the refusal names
 * the column, not the rewrite. Pinned against stock by the BQL oracle
 * (`scripts/bql-oracle/`, `source: w31-routine/352`). Remove once the engine lists
 * each account once on the default table; `verify:rustledger` checks the raw
 * engine and fails when it does.
 */

const REFUSAL =
  "accounts is not supported in this form on this ledger: a transaction here names one account on two or more postings (a buy and its cash in one brokerage account, a sale booked against two lots, a payment split over two cash postings), and this engine lists that account once per posting in accounts, where stock beanquery lists each account of the transaction once. The query path answers 'Assets:Cash' IN accounts (or NOT IN), length(accounts), and a plain accounts column, DISTINCT included, of a query with no GROUP BY or aggregate. joinstr(), findfirst(), ORDER BY on the column, its alias or ordinal, DISTINCT in a subquery, and the column read through a subquery are refused. FROM #postings lists each account once and answers them all.";

/** The query error for a read of `accounts` the rewrite cannot answer. */
export function postingAccountsError(
  query: string,
  repeats: () => RepeatedAccounts,
): QueryResult | undefined {
  if (planPostingAccounts(query).kind !== "refuse") return undefined;
  if (repeats().byId.size === 0) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: REFUSAL,
        code: null,
        phase: "query",
        hint: "Use 'X' IN accounts, length(accounts), a plain accounts column, or FROM #postings.",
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
 * `query` with each `length(accounts)` answered as stock and a `DISTINCT`
 * query's `LIMIT` taken off, and `finish`, which drops the repeats from the
 * plain `accounts` cells of the engine's answer, keeps alike `DISTINCT` rows
 * once, and applies that `LIMIT`. Both read `repeats` only when the query
 * needs it, and leave the query as written on a ledger where no transaction
 * names an account twice.
 */
export function withStockPostingAccounts(
  query: string,
  repeats: () => RepeatedAccounts,
): { query: string; finish: (result: QueryResult) => QueryResult } {
  const unchanged = { query, finish: (result: QueryResult) => result };
  const plan = planPostingAccounts(query);
  if (plan.kind !== "answer") return unchanged;
  const { byId } = repeats();
  if (byId.size === 0) return unchanged;
  const edits: Edit[] = [];
  if (plan.lengths.length > 0) {
    const terms = lengthTerms(byId);
    for (const call of plan.lengths) {
      edits.push({ ...call, text: `int(length(accounts)${terms})` });
    }
  }
  const { fill } = plan;
  if (fill?.limit !== undefined) edits.push({ ...fill.limit, text: "" });
  return {
    query: applyEdits(query, edits),
    finish: (result) => (fill === undefined ? result : filled(result, fill)),
  };
}

/**
 * The terms that turn the engine's `length(accounts)` into stock's: for each
 * transaction that names an account twice, the postings it has beyond its
 * accounts, grouped by that count. The terms read every row's id, so they are
 * one regex per count, which the engine compiles once.
 */
function lengthTerms(byId: RepeatedAccounts["byId"]): string {
  const groups = new Map<number, number[]>();
  for (const [id, counts] of byId) {
    let postings = 0;
    for (const count of counts.values()) postings += count;
    const repeats = postings - counts.size;
    const ids = groups.get(repeats);
    if (ids === undefined) groups.set(repeats, [id]);
    else ids.push(id);
  }
  let terms = "";
  for (const [repeats, ids] of [...groups].sort(([a], [b]) => a - b)) {
    terms += ` - ${repeats} * int(str(id) ~ '${idPattern(ids)}')`;
  }
  return terms;
}

/** The engine's answer with stock's `accounts` cells and `DISTINCT` rows. */
function filled(result: QueryResult, fill: Fill): QueryResult {
  let rows = result.rows.map((row) => {
    const out = [...row];
    for (const item of fill.items) {
      const cell = out[item];
      if (Array.isArray(cell)) out[item] = [...new Set(cell)].sort();
    }
    return out;
  });
  if (fill.distinct) {
    const seen = new Set<string>();
    rows = rows.filter((row) => {
      const key = JSON.stringify(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  if (fill.limit !== undefined) rows = rows.slice(0, fill.limit.count);
  return { ...result, rows };
}

type Span = { start: number; end: number };

/**
 * The plain `accounts` items of the outermost SELECT, by position, whether it
 * is `DISTINCT`, and the `LIMIT` the service applies in its place.
 */
type Fill = {
  items: number[];
  distinct: boolean;
  limit: (Span & { count: number }) | undefined;
};

type Plan =
  | { kind: "none" }
  | { kind: "refuse" }
  | { kind: "answer"; lengths: Span[]; fill: Fill | undefined };

const NONE: Plan = { kind: "none" };
const REFUSE: Plan = { kind: "refuse" };

/** Clauses whose top-level filter expression is evaluated in boolean context. */
const PREDICATE_CLAUSES: ReadonlySet<Own["clause"]> = new Set([
  "from",
  "where",
  "having",
]);

/** Words that may precede `(` without making it a function call. */
const NON_CALL_WORDS: ReadonlySet<string> = new Set([
  "select",
  "distinct",
  "all",
  "from",
  "where",
  "group",
  "having",
  "order",
  "pivot",
  "limit",
  "and",
  "or",
  "not",
  "in",
  "is",
  "as",
  "on",
  "between",
  "case",
  "when",
  "then",
  "else",
  "over",
]);

/** Whether `own[openIndex]` (`(`) opens grouping parens rather than a function call. */
function isGroupingParen(own: readonly Own[], openIndex: number): boolean {
  if (own[openIndex]?.token.text !== "(") return false;
  const before = own[openIndex - 1]?.token;
  return (
    before === undefined ||
    before.kind !== "word" ||
    NON_CALL_WORDS.has(lower(before))
  );
}

/**
 * Whether `own[at]` (`accounts`) is read solely as a boolean truthiness or
 * `IS [NOT] NULL` predicate inside `FROM`/`WHERE`/`HAVING` (e.g.
 * `FROM accounts AND flag = '*'`, `FROM accounts OR year = 2026`,
 * `WHERE accounts IS NOT NULL`). A list with repeated members has the same
 * truthiness and nullness as the deduplicated set, so these reads match stock
 * as written (w31-routine/590).
 */
function isBooleanOrNullRead(own: readonly Own[], at: number): boolean {
  const entry = own[at];
  if (entry === undefined || !PREDICATE_CLAUSES.has(entry.clause)) {
    return false;
  }
  const { clause } = entry;
  let lo = at;
  let hi = at;
  while (
    isGroupingParen(own, lo - 1) &&
    own[hi + 1]?.token.text === ")" &&
    own[lo - 1]?.clause === clause &&
    own[hi + 1]?.clause === clause
  ) {
    lo -= 1;
    hi += 1;
  }
  const prev = own[lo - 1];
  const prevWord = lower(prev?.token);
  const validPrev =
    prev !== undefined &&
    prev.clause === clause &&
    ((prev.rel === 0 && prevWord === clause) ||
      prevWord === "and" ||
      prevWord === "or" ||
      prevWord === "not" ||
      isGroupingParen(own, lo - 1));
  if (!validPrev) return false;

  const next = own[hi + 1];
  if (next === undefined || next.clause !== clause) return true;
  if (next.token.text === ";" || next.token.text === ")") return true;
  const nextWord = lower(next.token);
  if (nextWord === "and" || nextWord === "or") return true;
  if (nextWord === "is") {
    const afterIs = own[hi + 2];
    const afterIsWord = lower(afterIs?.token);
    if (afterIs?.clause === clause && afterIsWord === "null") return true;
    if (
      afterIs?.clause === clause &&
      afterIsWord === "not" &&
      own[hi + 3]?.clause === clause &&
      lower(own[hi + 3]?.token) === "null"
    ) {
      return true;
    }
  }
  return false;
}

/** How the query reads `accounts` on the default table; see the module comment. */
function planPostingAccounts(query: string): Plan {
  if (!/\baccounts\b/i.test(query)) return NONE;
  const tokens = tokenize(query);
  if (tokens === undefined) return NONE;
  const significant = tokens.filter((token) => token.kind !== "space");
  const rawScopes = selectScopes(significant);
  const parsed: Query = { scopes: rawScopes, significant };
  const scopes = rawScopes
    .map((scope) => ({
      ...scope,
      rows: postingRowsOf(scope.own, significant),
    }))
    .sort(
      (a, b) => (b.own[0]?.token.start ?? 0) - (a.own[0]?.token.start ?? 0),
    );
  // `#postings`, `#entries` and the other tables list each account once.
  if (!scopes.some(({ rows }) => rows === "default")) return NONE;
  const lengths: Span[] = [];
  const taintedOut = new Map<Own[], ReadonlySet<string>>();
  let fill: Fill | undefined;
  for (const { top, own, rows } of scopes) {
    if (rows === "postings" || rows === "other") continue;
    // A membership test or boolean/nullness filter reads the members alike, repeated or not.
    const reads = own.flatMap((_, at) =>
      isMention(own, at, "accounts") &&
      lower(own[at - 1]?.token) !== "in" &&
      !isBooleanOrNullRead(own, at)
        ? [at]
        : [],
    );
    if (rows === "subquery") {
      if (reads.length > 0) return REFUSE;
      const inner = subqueryOf(parsed, own);
      const innerNames =
        inner !== undefined ? taintedOut.get(inner) : undefined;
      if (innerNames === undefined) continue;
      if (starItem(own)) return REFUSE;
      for (let at = 0; at < own.length; at += 1) {
        const token = own[at]?.token;
        if (token?.kind !== "word") continue;
        const name = lower(token);
        if (
          innerNames.has(name) &&
          isMention(own, at, name) &&
          lower(own[at - 1]?.token) !== "in" &&
          !isBooleanOrNullRead(own, at)
        ) {
          return REFUSE;
        }
      }
      continue;
    }
    const items: { item: number; alias: string | undefined }[] = [];
    let calls = 0;
    for (const at of reads) {
      const call = lengthAt(own, at);
      if (call !== undefined) {
        lengths.push(call);
        calls += 1;
        continue;
      }
      const item = plainItemAt(own, at);
      if (item === undefined) return REFUSE;
      items.push(item);
    }
    // The `length()` rewrite reads the posting's own `id`.
    if (calls > 0 && declaresAlias(own, "id")) return REFUSE;
    if (items.length === 0) continue;
    const distinct = lower(own[1]?.token) === "distinct";
    if (
      !keepsRows(own) ||
      items.some(
        ({ alias }) =>
          alias !== undefined && readsAlias(own, significant, alias),
      )
    ) {
      return REFUSE;
    }
    if (!top) {
      if (distinct) return REFUSE;
      const itemNames = new Map(
        items.map(({ item, alias }) => [item, alias ?? "accounts"]),
      );
      const outNames = new Set<string>();
      selectItems(own).forEach((item, index) => {
        const taintedName = itemNames.get(index);
        if (taintedName !== undefined) {
          outNames.add(taintedName);
          return;
        }
        const outName = item.alias ?? columnName(item.expr);
        if (outName !== undefined) outNames.delete(outName);
      });
      taintedOut.set(own, outNames);
      continue;
    }
    const positions = items.map(({ item }) => item);
    if (ordersByOrdinal(own, positions)) return REFUSE;
    let limit: Fill["limit"];
    if (distinct) {
      const read = limitOf(own);
      if (read === "unread") return REFUSE;
      limit = read;
    }
    fill = { items: positions, distinct, limit };
  }
  if (lengths.length === 0 && fill === undefined) return NONE;
  return { kind: "answer", lengths, fill };
}

/** The SELECT's `LIMIT <n>`, or `"unread"` when it has one of another shape. */
function limitOf(own: Own[]): Fill["limit"] | "unread" {
  const at = own.findIndex(
    ({ token, rel, clause }) =>
      rel === 0 && clause === "limit" && lower(token) === "limit",
  );
  if (at === -1) return undefined;
  const keyword = own[at]?.token;
  const count = own[at + 1]?.token;
  if (keyword === undefined || count === undefined) return "unread";
  if (!/^\d+$/.test(count.text)) return "unread";
  return { start: keyword.start, end: count.end, count: Number(count.text) };
}
