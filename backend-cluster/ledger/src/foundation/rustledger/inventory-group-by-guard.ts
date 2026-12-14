import type { QueryResult } from "@rustledger/wasm";
import {
  aliasedItem,
  callArgSpans,
  lower,
  type Own,
  type Query,
  scopeIndex,
  selectItems,
  selectScopes,
  type Span,
  spanColumnName,
  spanOf,
  subqueryColumn,
  subqueryOf,
  unwrappedSpan,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * `GROUP BY` over a value stock beanquery cannot hash (w23-routine/129, w31-routine/351,
 * w31-routine/359, w31-routine/542).
 *
 * Stock beanquery 0.2.0 refuses to group by an inventory or a set (`GROUP-BY
 * a non-hashable type is not supported`). rustledger 0.24.0 answers both,
 * wrongly:
 *
 * - An inventory column, postings' `balance` or the MCP-only
 *   `account_balance` sibling (w23-routine/179), collapses every row into one group,
 *   while `SELECT DISTINCT balance` finds each value.
 * - An inventory a call computes, `units`, `cost`, `value`, `convert`,
 *   `filter_currency`, or `coalesce` of one of those columns or of another
 *   such call, keys its groups no better: `units(balance)`, `value(balance)`,
 *   `filter_currency(balance, 'USD')` and `coalesce(balance, balance)`
 *   collapse every row into one group, and `cost(balance)` or
 *   `convert(balance, 'USD')` split rows into groups that print alike.
 * - A set column, `tags`, `links`, `other_accounts` or `accounts` (bare or
 *   wrapped in `coalesce(…)`), is keyed by its text, which keeps the order
 *   its members were written in, while the set renderer sorts them. A set
 *   written `#work #trip` on one transaction and `#trip #work` on another
 *   reads as two groups that print the same key, so `HAVING count(*) > 1`
 *   drops it. `SELECT DISTINCT tags` keys the set by its sorted text and
 *   finds it once.
 *
 * Both are refused before the query runs, naming the forms that answer. The
 * engine keys `GROUP BY position` by its units alone and a number by its
 * written places, so the query path groups those by keys that compare as
 * stock does (`stock-group-keys.ts`, w31-routine/235) instead of refusing them.
 *
 * Each SELECT, a subquery's included, is read on its own. One of its
 * `GROUP BY` keys refuses when it names such a column or call:
 *
 * - by name, in any case, optionally `table.`-prefixed or parenthesized;
 * - by an alias the SELECT gives the column (`tags AS t … GROUP BY t`). A
 *   key that names an alias reads the aliased item, on both engines, so
 *   `payee AS tags … GROUP BY tags` groups by payee and answers;
 * - by the ordinal of a SELECT item that is the column (`GROUP BY 1`);
 * - over a `FROM (SELECT …)`, by the name the subquery gives the column.
 *
 * A call or expression with a scalar result (`joinstr(tags)`,
 * `joinstr(coalesce(tags, tags))`, `empty(units(balance))`,
 * `only('USD', coalesce(balance, balance))`) groups by that result and is left
 * alone, as stock groups it, and so are the words of a string literal. So are
 * the inventory calls over a position or an amount (`units(position)`,
 * `cost(position)`), which return an amount on both engines. `neg()`, `abs()`
 * and `possign()` of an inventory are left to the engine, which refuses them
 * in any clause. `PIVOT BY` needs an explicit `GROUP BY` on the engine, so
 * the refusal covers it too. Remove once the engine hashes inventories and
 * sets as stock does; the live checks in `scripts/verify-rustledger.ts` show
 * when.
 */
const INVENTORY_COLUMNS: ReadonlySet<string> = new Set([
  "balance",
  "account_balance",
]);

/** Calls that return an inventory when their first argument is one. */
const INVENTORY_CALLS: ReadonlySet<string> = new Set([
  "units",
  "cost",
  "value",
  "convert",
  "filter_currency",
]);

/** The set columns, each with two members a membership test could name. */
const SET_COLUMNS: ReadonlyMap<string, readonly [string, string]> = new Map([
  ["tags", ["'trip'", "'work'"]],
  ["links", ["'invoice-42'", "'refund-42'"]],
  ["other_accounts", ["'Assets:Cash'", "'Liabilities:Card'"]],
  ["accounts", ["'Assets:Cash'", "'Liabilities:Card'"]],
] as const);

/** A non-hashable GROUP BY key: bare inventory column, inventory call, or set. */
type Grouped =
  | { kind: "inventory-column"; name: string }
  | { kind: "inventory-call"; own: Own[]; lo: number; hi: number }
  | { kind: "set"; name: string };

const isInventoryGrouped = (grouped: Grouped | undefined): boolean =>
  grouped !== undefined && grouped.kind !== "set";

type Task =
  | { kind: "span"; own: Own[]; lo: number; hi: number }
  | { kind: "column"; own: Own[]; name: string };

type Frame =
  | { kind: "column"; own: Own[]; name: string }
  | { kind: "inventory-call"; own: Own[]; lo: number; hi: number }
  | {
      kind: "coalesce";
      own: Own[];
      lo: number;
      hi: number;
      args: Span[];
      next: number;
      firstSet: Grouped | undefined;
    };

/** Per-query memos so nested calls, wide coalesce(), and subqueries stay O(n). */
class EvalState {
  readonly itemMemos = new Map<Own[], Grouped | undefined>();
  private readonly colMemos = new Map<
    Own[],
    Map<string, Grouped | undefined>
  >();
  private readonly callMemos = new Map<
    Own[],
    Map<number, Grouped | undefined>
  >();

  colMemoOf(own: Own[]): Map<string, Grouped | undefined> {
    let memo = this.colMemos.get(own);
    if (memo === undefined) {
      memo = new Map();
      this.colMemos.set(own, memo);
    }
    return memo;
  }

  callMemoOf(own: Own[]): Map<number, Grouped | undefined> {
    let memo = this.callMemos.get(own);
    if (memo === undefined) {
      memo = new Map();
      this.callMemos.set(own, memo);
    }
    return memo;
  }
}

/** The query error for a `GROUP BY` on an inventory or a set, or `undefined`. */
export function inventoryGroupByError(query: string): QueryResult | undefined {
  if (!/\bgroup\b/i.test(query)) return undefined;
  const tokens = tokenize(query);
  if (tokens === undefined) return undefined;
  const significant = tokens.filter((token) => token.kind !== "space");
  const parsed: Query = {
    scopes: selectScopes(significant),
    significant,
  };
  const state = new EvalState();
  for (const { own } of parsed.scopes) {
    for (const [lo, hi] of groupKeySpans(own)) {
      const grouped = keyColumn(parsed, state, own, lo, hi);
      if (grouped !== undefined) return refusal(query, grouped);
    }
  }
  return undefined;
}

/** The SELECT's `GROUP BY` keys as spans of `own`. */
function groupKeySpans(own: Own[]): Span[] {
  const start = own.findIndex((entry) => entry.clause === "group");
  if (start === -1 || lower(own[start + 1]?.token) !== "by") return [];
  let end = start + 2;
  while (end < own.length && own[end]?.clause === "group") end += 1;
  const spans: Span[] = [];
  let lo = start + 2;
  for (let at = lo; at < end; at += 1) {
    const entry = own[at] as Own;
    if (entry.rel === 0 && entry.token.text === ",") {
      spans.push([lo, at]);
      lo = at + 1;
    }
  }
  spans.push([lo, end]);
  return spans;
}

/**
 * The inventory column, inventory call, or set column a `GROUP BY` key reads,
 * or `undefined`.
 */
function keyColumn(
  query: Query,
  state: EvalState,
  own: Own[],
  lo: number,
  hi: number,
): Grouped | undefined {
  const index = scopeIndex(own);
  const [innerLo, innerHi] = unwrappedSpan(own, index.after, lo, hi);
  if (innerHi - innerLo === 1) {
    const only = own[innerLo]?.token;
    if (only !== undefined && /^\d+$/.test(only.text)) {
      const item = selectItems(own)[Number(only.text) - 1];
      return item === undefined
        ? undefined
        : evalSelectItem(query, state, own, item.expr);
    }
    if (only?.kind === "word") {
      const named = aliasedItem(own, lower(only));
      if (named !== undefined) return evalSelectItem(query, state, own, named);
    }
  }
  return evalGrouped(query, state, {
    kind: "span",
    own,
    lo: innerLo,
    hi: innerHi,
  });
}

/**
 * Evaluates a `SELECT` item expression, memoized per slice so repeated
 * ordinals or aliases referencing the same item run in O(1) after the first.
 */
function evalSelectItem(
  query: Query,
  state: EvalState,
  own: Own[],
  expr: Own[],
): Grouped | undefined {
  if (state.itemMemos.has(expr)) return state.itemMemos.get(expr);
  const span = spanOf(own, expr);
  const grouped =
    span === undefined
      ? undefined
      : evalGrouped(query, state, {
          kind: "span",
          own,
          lo: span[0],
          hi: span[1],
        });
  state.itemMemos.set(expr, grouped);
  return grouped;
}

/**
 * Evaluates whether an expression or column produces a non-hashable inventory
 * or set. Uses an explicit stack and per-scope memos so deeply nested calls
 * (`units(…)`, `coalesce(…)`), wide `coalesce(…)` lists, and nested
 * `FROM (SELECT coalesce(b, b) AS b …)` subqueries stay O(n) without growing
 * the JS call stack or slicing intermediate strings (w31-routine/381,
 * w31-routine/542).
 */
function evalGrouped(
  query: Query,
  state: EvalState,
  initial: Task,
): Grouped | undefined {
  const stack: Frame[] = [];
  let task: Task | undefined = initial;
  let value: Grouped | undefined;

  for (;;) {
    if (task !== undefined) {
      const current: Task = task;
      task = undefined;

      if (current.kind === "column") {
        const memo = state.colMemoOf(current.own);
        if (memo.has(current.name)) {
          value = memo.get(current.name);
        } else {
          const inner = subqueryOf(query, current.own);
          if (inner === undefined) {
            value = INVENTORY_COLUMNS.has(current.name)
              ? { kind: "inventory-column", name: current.name }
              : SET_COLUMNS.has(current.name)
                ? { kind: "set", name: current.name }
                : undefined;
            memo.set(current.name, value);
          } else {
            const read = subqueryColumn(inner, current.name, query);
            if (read === undefined) {
              value = undefined;
              memo.set(current.name, undefined);
            } else if (read === "passed") {
              stack.push({
                kind: "column",
                own: current.own,
                name: current.name,
              });
              task = { kind: "column", own: inner, name: current.name };
              continue;
            } else if (state.itemMemos.has(read)) {
              value = state.itemMemos.get(read);
              memo.set(current.name, value);
            } else {
              const span = spanOf(inner, read);
              if (span === undefined) {
                value = undefined;
                memo.set(current.name, undefined);
              } else {
                stack.push({
                  kind: "column",
                  own: current.own,
                  name: current.name,
                });
                task = { kind: "span", own: inner, lo: span[0], hi: span[1] };
                continue;
              }
            }
          }
        }
      } else {
        const index = scopeIndex(current.own);
        const [lo, hi] = unwrappedSpan(
          current.own,
          index.after,
          current.lo,
          current.hi,
        );
        const name = spanColumnName(current.own, lo, hi);
        if (name !== undefined) {
          task = { kind: "column", own: current.own, name };
          continue;
        }
        const open = lo + 1;
        const close = hi - 1;
        const isCall =
          hi - lo >= 3 &&
          current.own[lo]?.token.kind === "word" &&
          current.own[open]?.token.text === "(" &&
          current.own[close]?.token.text === ")" &&
          index.after[open] === close;

        if (!isCall) {
          value = undefined;
        } else {
          const memo = state.callMemoOf(current.own);
          if (memo.has(lo)) {
            value = memo.get(lo);
          } else {
            const fn = lower(current.own[lo]?.token);
            if (fn === "coalesce") {
              const args = callArgSpans(index, open, close);
              const first = args[0];
              if (first === undefined) {
                value = undefined;
                memo.set(lo, undefined);
              } else {
                stack.push({
                  kind: "coalesce",
                  own: current.own,
                  lo,
                  hi,
                  args,
                  next: 1,
                  firstSet: undefined,
                });
                task = {
                  kind: "span",
                  own: current.own,
                  lo: first[0],
                  hi: first[1],
                };
                continue;
              }
            } else if (INVENTORY_CALLS.has(fn)) {
              const args = callArgSpans(index, open, close);
              const first = args[0];
              if (first === undefined || first[0] >= first[1]) {
                value = undefined;
                memo.set(lo, undefined);
              } else {
                stack.push({
                  kind: "inventory-call",
                  own: current.own,
                  lo,
                  hi,
                });
                task = {
                  kind: "span",
                  own: current.own,
                  lo: first[0],
                  hi: first[1],
                };
                continue;
              }
            } else {
              value = undefined;
              memo.set(lo, undefined);
            }
          }
        }
      }
    }

    const frame = stack.pop();
    if (frame === undefined) return value;

    if (frame.kind === "column") {
      state.colMemoOf(frame.own).set(frame.name, value);
    } else if (frame.kind === "inventory-call") {
      // A call over a set answers (or errors on type); over an inventory,
      // each enclosing inventory call is one too, and the key reads the outermost.
      value = isInventoryGrouped(value)
        ? { kind: "inventory-call", own: frame.own, lo: frame.lo, hi: frame.hi }
        : undefined;
      state.callMemoOf(frame.own).set(frame.lo, value);
    } else {
      if (isInventoryGrouped(value)) {
        value = {
          kind: "inventory-call",
          own: frame.own,
          lo: frame.lo,
          hi: frame.hi,
        };
        state.callMemoOf(frame.own).set(frame.lo, value);
        continue;
      }
      if (value !== undefined) {
        frame.firstSet ??= value;
      }
      if (frame.next < frame.args.length) {
        const nextArg = frame.args[frame.next] as Span;
        frame.next += 1;
        stack.push(frame);
        task = { kind: "span", own: frame.own, lo: nextArg[0], hi: nextArg[1] };
      } else {
        value = frame.firstSet;
        state.callMemoOf(frame.own).set(frame.lo, value);
      }
    }
  }
}

/** The text of `query` spanned by `own[lo..hi)`, as written. */
function spanText(query: string, own: Own[], lo: number, hi: number): string {
  const first = own[lo];
  const last = own[hi - 1];
  return first === undefined || last === undefined
    ? ""
    : query.slice(first.token.start, last.token.end);
}

/** The refusal for a key that reads `grouped`: a column or a call's span. */
function refusal(query: string, grouped: Grouped): QueryResult {
  const [message, hint] = refusalText(query, grouped);
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint,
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

/** The message and hint that name what `grouped` is and the forms that answer. */
function refusalText(query: string, grouped: Grouped): [string, string] {
  if (grouped.kind === "set") {
    const members = SET_COLUMNS.get(grouped.name) as readonly [string, string];
    return [
      `GROUP-BY a non-hashable type is not supported: ${grouped.name} is a set, and stock beanquery refuses to group by one. This engine would key each set by the order its members were written in, so one set written in two orders would read as two groups that print alike. List each set once with SELECT DISTINCT ${grouped.name}, or total the rows whose ${grouped.name} hold given members with one IN test per member (WHERE ${members[0]} IN ${grouped.name} AND ${members[1]} IN ${grouped.name}).`,
      `Replace GROUP BY ${grouped.name} with SELECT DISTINCT ${grouped.name}, or filter with WHERE ${members[0]} IN ${grouped.name}.`,
    ];
  }
  if (grouped.kind === "inventory-column") {
    return [
      `Grouping by the inventory column ${grouped.name} is not supported by this query engine: it would collapse every row into one group. List distinct inventories with SELECT DISTINCT ${grouped.name}, or group by a scalar column such as account, instead.`,
      `Replace GROUP BY ${grouped.name} with SELECT DISTINCT ${grouped.name} or a scalar group key.`,
    ];
  }
  const call = spanText(query, grouped.own, grouped.lo, grouped.hi);
  return [
    `GROUP-BY a non-hashable type is not supported: ${call} is an inventory, and stock beanquery refuses to group by one. This query engine would key its groups wrongly, putting every row in one group or splitting rows into groups that print alike. List each inventory once with SELECT DISTINCT ${call}, or group by a scalar key such as account instead.`,
    `Replace GROUP BY ${call} with SELECT DISTINCT ${call} or a scalar group key.`,
  ];
}
