import type { QueryResult } from "@rustledger/wasm";
import {
  aliasedItem,
  applyEdits,
  callArgSpans,
  type Edit,
  lower,
  type Own,
  type Query,
  scopeIndex,
  type Span,
  spanColumnName,
  spanOf,
  subqueryColumn,
  subqueryOf,
  unwrappedSpan,
} from "./bql-select-scopes";

/**
 * The inventory a `cost(…)` or `value(…)` call reads (w31-routine/358,
 * w31-routine/360, w31-routine/541), and the probes the engine answers per
 * position that check it. Shared by `inventory-cost-guard.ts` and
 * `inventory-value-guard.ts`, which each judge the probe's rows for their own
 * engine gap, so either can go on its own once the engine reads that call as
 * stock does.
 */

/** An inventory a call reads, and how it can be checked. */
export type Inventory =
  /** `sum(X)` of a posting's value `X`: one group of the SELECT `own`. */
  | { kind: "sum"; own: Own[]; of: Own[] }
  /** A running `balance` of the SELECT `own`'s rows. */
  | { kind: "balance"; own: Own[] }
  /**
   * An inventory with no per-position probe: `units`, `value`, `convert`,
   * `filter_currency`, `coalesce`, `sum(<inventory>)`, the engine's
   * `account_balance`, or an alias. `lotFree` holds only when every inventory
   * it can return holds no lot (`units(…)`, `value(…)`, `convert(…)`, or
   * wrappers/`coalesce(…)` over such inventories alone).
   */
  | { kind: "unchecked"; lotFree: boolean };

/** A contiguous `[lo, hi)` slice of one SELECT's own tokens. */
type OwnSpan = { own: Own[]; lo: number; hi: number };

/** One `name(…)` call whose first argument is an inventory. */
export type InventoryCall = {
  /** Start offset of the call in the query string. */
  start: number;
  /** End offset of the call in the query string. */
  end: number;
  /** Number of arguments passed to the call. */
  argCount: number;
  /** Second argument span when `argCount === 2`, else `undefined`. */
  secondArg: OwnSpan | undefined;
  inventory: Inventory;
};

const UNCHECKED: Inventory = { kind: "unchecked", lotFree: false };
const LOT_FREE_INVENTORY: Inventory = { kind: "unchecked", lotFree: true };

/** Whether the inventory holds no lot, whatever it was taken from. */
export function isLotFree(inventory: Inventory): boolean {
  return inventory.kind === "unchecked" && inventory.lotFree;
}

/**
 * Functions that return an inventory when their first argument is one. Not
 * `cost`: the engine returns the cost of an inventory as one Amount, which
 * `inventory-cost-guard.ts` checks where it is computed. `coalesce` is handled
 * separately because any of its arguments may be an inventory.
 */
const INVENTORY_FUNCTIONS: ReadonlySet<string> = new Set([
  "units",
  "value",
  "convert",
  "filter_currency",
  "neg",
  "abs",
  "first",
  "last",
  "min",
  "max",
  "any_value",
  "only",
]);

/** Calls whose inventory holds no lot, so its value converts nothing. */
const LOT_FREE_FUNCTIONS: ReadonlySet<string> = new Set([
  "units",
  "value",
  "convert",
]);

/** Clauses where a name reads the SELECT's own alias first. */
const ALIAS_CLAUSES: ReadonlySet<string> = new Set([
  "group",
  "having",
  "order",
  "pivot",
]);

type Task =
  | { kind: "span"; own: Own[]; lo: number; hi: number }
  | { kind: "column"; own: Own[]; name: string };

type Frame =
  | { kind: "column"; own: Own[]; name: string }
  | { kind: "sum"; own: Own[]; callAt: number; first: Span }
  | { kind: "call"; own: Own[]; callAt: number; name: string }
  | {
      kind: "coalesce";
      own: Own[];
      callAt: number;
      args: Span[];
      next: number;
      hasInventory: boolean;
      allLotFree: boolean;
    };

/** Per-query memos so nested calls and subqueries stay O(n). */
class EvalState {
  private readonly colMemos = new Map<
    Own[],
    Map<string, Inventory | undefined>
  >();
  private readonly callMemos = new Map<
    Own[],
    Map<number, Inventory | undefined>
  >();

  colMemoOf(own: Own[]): Map<string, Inventory | undefined> {
    let memo = this.colMemos.get(own);
    if (memo === undefined) {
      memo = new Map();
      this.colMemos.set(own, memo);
    }
    return memo;
  }

  callMemoOf(own: Own[]): Map<number, Inventory | undefined> {
    let memo = this.callMemos.get(own);
    if (memo === undefined) {
      memo = new Map();
      this.callMemos.set(own, memo);
    }
    return memo;
  }
}

/**
 * Every `name(…)` call, in every SELECT, whose first argument is an
 * inventory.
 */
export function inventoryCalls(parsed: Query, name: string): InventoryCall[] {
  const calls: InventoryCall[] = [];
  const state = new EvalState();
  for (const { own } of parsed.scopes) {
    const index = scopeIndex(own);
    own.forEach((entry, at) => {
      if (
        lower(entry.token) !== name ||
        own[at + 1]?.token.text !== "(" ||
        own[at - 1]?.token.text === "."
      ) {
        return;
      }
      const open = at + 1;
      const end = matchingClose(own, index.after, open);
      if (end === -1) return;
      const args = callArgSpans(index, open, end);
      const first = args[0];
      if (first === undefined || first[0] >= first[1]) return;
      const inventory = argumentInventory(
        parsed,
        state,
        own,
        first,
        entry.clause,
      );
      if (inventory === undefined) return;
      const second = args.length === 2 ? args[1] : undefined;
      calls.push({
        start: entry.token.start,
        end: (own[end] as Own).token.end,
        argCount: args.length,
        secondArg:
          second === undefined
            ? undefined
            : { own, lo: second[0], hi: second[1] },
        inventory,
      });
    });
  }
  return calls;
}

/** The index of the `)` that closes the `(` at `own[open]`, or -1. */
function matchingClose(own: Own[], after: Int32Array, open: number): number {
  const close = after[open] as number;
  return close < own.length &&
    (own[close] as Own).rel === (own[open] as Own).rel &&
    (own[close] as Own).token.text === ")"
    ? close
    : -1;
}

/**
 * The inventory a call's argument is. In `GROUP BY`, `HAVING`, `ORDER BY`
 * and `PIVOT BY` a bare name reads the SELECT's alias first, as the engine
 * reads it.
 */
function argumentInventory(
  query: Query,
  state: EvalState,
  own: Own[],
  argument: Span,
  clause: string,
): Inventory | undefined {
  const index = scopeIndex(own);
  const [lo, hi] = unwrappedSpan(own, index.after, argument[0], argument[1]);
  const name = spanColumnName(own, lo, hi);
  if (ALIAS_CLAUSES.has(clause) && name !== undefined) {
    const named = aliasedItem(own, name);
    if (named !== undefined) {
      const span = spanOf(own, named);
      if (span === undefined) return undefined;
      return evalInventory(query, state, {
        kind: "span",
        own,
        lo: span[0],
        hi: span[1],
      }) === undefined
        ? undefined
        : UNCHECKED;
    }
  }
  return evalInventory(query, state, { kind: "span", own, lo, hi });
}

/**
 * The inventory an expression or column evaluates to, or `undefined` when it
 * is not one. Uses an explicit stack and per-scope memos so deeply nested
 * calls (`coalesce(…)`, `units(…)`) and subqueries (`SELECT coalesce(b, b) AS
 * b FROM (…)`) run in O(n) time without growing the JS call stack.
 */
function evalInventory(
  query: Query,
  state: EvalState,
  initial: Task,
): Inventory | undefined {
  const stack: Frame[] = [];
  let task: Task | undefined = initial;
  let value: Inventory | undefined;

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
            value =
              current.name === "balance"
                ? { kind: "balance", own: current.own }
                : current.name === "account_balance"
                  ? UNCHECKED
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
        const open = lo + 1;
        const close = hi - 1;
        const isCall =
          hi - lo >= 3 &&
          current.own[lo]?.token.kind === "word" &&
          current.own[open]?.token.text === "(" &&
          current.own[close]?.token.text === ")" &&
          index.after[open] === close;

        if (!isCall) {
          const name = spanColumnName(current.own, lo, hi);
          if (name === undefined) {
            value = undefined;
          } else {
            task = { kind: "column", own: current.own, name };
            continue;
          }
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
                  callAt: lo,
                  args,
                  next: 1,
                  hasInventory: false,
                  allLotFree: true,
                });
                task = {
                  kind: "span",
                  own: current.own,
                  lo: first[0],
                  hi: first[1],
                };
                continue;
              }
            } else if (fn === "sum") {
              const args = callArgSpans(index, open, close);
              const first = args[0];
              if (args.length !== 1 || first === undefined) {
                value = undefined;
                memo.set(lo, undefined);
              } else {
                stack.push({
                  kind: "sum",
                  own: current.own,
                  callAt: lo,
                  first,
                });
                task = {
                  kind: "span",
                  own: current.own,
                  lo: first[0],
                  hi: first[1],
                };
                continue;
              }
            } else if (INVENTORY_FUNCTIONS.has(fn)) {
              const args = callArgSpans(index, open, close);
              const first = args[0];
              if (first === undefined) {
                value = undefined;
                memo.set(lo, undefined);
              } else {
                stack.push({
                  kind: "call",
                  own: current.own,
                  callAt: lo,
                  name: fn,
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
    } else if (frame.kind === "sum") {
      value =
        value === undefined
          ? {
              kind: "sum",
              own: frame.own,
              of: frame.own.slice(frame.first[0], frame.first[1]),
            }
          : UNCHECKED;
      state.callMemoOf(frame.own).set(frame.callAt, value);
    } else if (frame.kind === "call") {
      if (value !== undefined) {
        // One of the rows' inventories, each of which the probe checks.
        const picksRow = frame.name === "first" || frame.name === "last";
        if (!(picksRow && (value.kind === "balance" || value.kind === "sum"))) {
          value =
            LOT_FREE_FUNCTIONS.has(frame.name) || isLotFree(value)
              ? LOT_FREE_INVENTORY
              : UNCHECKED;
        }
      }
      state.callMemoOf(frame.own).set(frame.callAt, value);
    } else {
      if (value !== undefined) {
        frame.hasInventory = true;
        if (!isLotFree(value)) {
          frame.allLotFree = false;
          value = UNCHECKED;
          state.callMemoOf(frame.own).set(frame.callAt, value);
          continue;
        }
      }
      if (frame.next < frame.args.length) {
        const nextArg = frame.args[frame.next] as Span;
        frame.next += 1;
        stack.push(frame);
        task = { kind: "span", own: frame.own, lo: nextArg[0], hi: nextArg[1] };
      } else {
        value = !frame.hasInventory
          ? undefined
          : frame.allLotFree
            ? LOT_FREE_INVENTORY
            : UNCHECKED;
        state.callMemoOf(frame.own).set(frame.callAt, value);
      }
    }
  }
}

/**
 * The SELECT `own` run on its own with `items` added to its list, so the
 * answer's last columns are theirs, one row per group. A `PIVOT BY` is left
 * out, so the rows are the groups the pivot would spread.
 */
export function probeGroups(
  query: string,
  own: Own[],
  items: string[],
  run: (query: string) => QueryResult,
): QueryResult {
  const first = own[0] as Own;
  const start = first.token.start;
  const lastItem = own.filter((entry) => entry.clause === "select").pop();
  const pivot = own.filter((entry) => entry.clause === "pivot");
  const at = (lastItem ?? first).token.end - start;
  const added = items.map((item) => `, ${item}`).join("");
  const edits: Edit[] = [{ start: at, end: at, text: added }];
  const [pivotStart] = pivot;
  const pivotEnd = pivot[pivot.length - 1];
  if (pivotStart !== undefined && pivotEnd !== undefined) {
    edits.push({
      start: pivotStart.token.start - start,
      end: pivotEnd.token.end - start,
      text: "",
    });
  }
  const end = (own[own.length - 1] as Own).token.end;
  return run(applyEdits(query.slice(start, end), edits));
}

/**
 * `SELECT <items>` over the SELECT `own`'s own `FROM` and `WHERE`, one row
 * per posting in the engine's order: the rows its running `balance` adds up.
 */
export function probeRows(
  query: string,
  own: Own[],
  items: string[],
  run: (query: string) => QueryResult,
): QueryResult {
  const rows = own.filter(
    (entry) => entry.clause === "from" || entry.clause === "where",
  );
  const [from] = rows;
  const last = rows[rows.length - 1];
  const select = `SELECT ${items.join(", ")}`;
  return run(
    from === undefined || last === undefined
      ? select
      : `${select} ${query.slice(from.token.start, last.token.end)}`,
  );
}

export const isInventory = (cell: unknown): cell is { positions: unknown[] } =>
  Array.isArray((cell as { positions?: unknown } | null)?.positions);

export function failed(result: QueryResult): boolean {
  return result.errors.some((error) => error.severity === "error");
}
