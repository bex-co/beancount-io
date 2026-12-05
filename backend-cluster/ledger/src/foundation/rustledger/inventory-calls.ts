import type { QueryResult } from "@rustledger/wasm";
import {
  applyEdits,
  callOf,
  columnName,
  type Edit,
  lower,
  type Own,
  type Query,
  selectItems,
  subqueryColumn,
  subqueryOf,
  unwrapped,
} from "./bql-select-scopes";

/**
 * The inventory a `cost(…)` or `value(…)` call reads (w31/358, w31/360), and
 * the probes the engine answers per position that check it. Shared by
 * `inventory-cost-guard.ts` and `inventory-value-guard.ts`, which each judge
 * the probe's rows for their own engine gap, so either can go on its own once
 * the engine reads that call as stock does.
 */

/** An inventory a call reads, and how it can be checked. */
export type Inventory =
  /** `sum(X)` of a posting's value `X`: one group of the SELECT `own`. */
  | { kind: "sum"; own: Own[]; of: Own[] }
  /** A running `balance` of the SELECT `own`'s rows. */
  | { kind: "balance"; own: Own[] }
  /** `units`, `value`, `convert`, `filter_currency`, … of another inventory. */
  | { kind: "call"; name: string; of: Inventory }
  /** `sum(<inventory>)`, the engine's `account_balance`, or an alias. */
  | { kind: "unchecked" };

/** One `name(…)` call whose first argument is an inventory. */
export type InventoryCall = {
  /** The call as written. */
  text: string;
  /** Its arguments, the inventory first. */
  args: Own[][];
  inventory: Inventory;
};

const UNCHECKED: Inventory = { kind: "unchecked" };

/**
 * Functions that return an inventory when their first argument is one. Not
 * `cost`: the engine returns the cost of an inventory as one Amount, which
 * `inventory-cost-guard.ts` checks where it is computed.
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

/** Clauses where a name reads the SELECT's own alias first. */
const ALIAS_CLAUSES: ReadonlySet<string> = new Set([
  "group",
  "having",
  "order",
  "pivot",
]);

/**
 * Every `name(…)` call, in every SELECT, whose first argument is an
 * inventory.
 */
export function inventoryCalls(
  query: string,
  parsed: Query,
  name: string,
): InventoryCall[] {
  const calls: InventoryCall[] = [];
  for (const { own } of parsed.scopes) {
    own.forEach((entry, at) => {
      if (
        lower(entry.token) !== name ||
        own[at + 1]?.token.text !== "(" ||
        own[at - 1]?.token.text === "."
      ) {
        return;
      }
      const end = closeAt(own, at + 1);
      const call = end === -1 ? undefined : callOf(own.slice(at, end + 1));
      const [argument] = call?.args ?? [];
      if (call === undefined || argument === undefined) return;
      const inventory = argumentInventory(parsed, own, argument, entry.clause);
      if (inventory === undefined) return;
      const close = own[end]?.token.end as number;
      calls.push({
        text: query.slice(entry.token.start, close),
        args: call.args,
        inventory,
      });
    });
  }
  return calls;
}

/** The index of the `)` that closes the `(` at `own[open]`, or -1. */
function closeAt(own: Own[], open: number): number {
  const depth = own[open]?.rel;
  for (let at = open + 1; at < own.length; at += 1) {
    const entry = own[at] as Own;
    if (entry.rel === depth && entry.token.text === ")") return at;
  }
  return -1;
}

/**
 * The inventory a call's argument is. In `GROUP BY`, `HAVING`, `ORDER BY`
 * and `PIVOT BY` a bare name reads the SELECT's alias first, as the engine
 * reads it.
 */
function argumentInventory(
  query: Query,
  own: Own[],
  argument: Own[],
  clause: string,
): Inventory | undefined {
  const name = columnName(argument);
  if (ALIAS_CLAUSES.has(clause) && name !== undefined) {
    const named = selectItems(own).find((item) => item.alias === name);
    if (named !== undefined) {
      return inventoryOf(query, own, named.expr) && UNCHECKED;
    }
  }
  return inventoryOf(query, own, argument);
}

/** The inventory an expression is, or `undefined` when it is not one. */
function inventoryOf(
  query: Query,
  own: Own[],
  expr: Own[],
): Inventory | undefined {
  const inner = unwrapped(expr);
  const call = callOf(inner);
  if (call === undefined) {
    const name = columnName(inner);
    return name === undefined ? undefined : columnInventory(query, own, name);
  }
  const [first] = call.args;
  if (first === undefined) return undefined;
  const of = inventoryOf(query, own, first);
  if (call.name === "sum") {
    if (call.args.length !== 1) return undefined;
    return of === undefined ? { kind: "sum", own, of: first } : UNCHECKED;
  }
  if (of === undefined || !INVENTORY_FUNCTIONS.has(call.name)) return undefined;
  // One of the rows' inventories, each of which the probe checks.
  const picksRow = call.name === "first" || call.name === "last";
  return picksRow && (of.kind === "balance" || of.kind === "sum")
    ? of
    : { kind: "call", name: call.name, of };
}

/**
 * The inventory the column `name` is in the SELECT's rows: the running
 * `balance`, or over a `FROM (SELECT …)`, the inventory the subquery hands
 * on, checked on the subquery's own rows.
 */
function columnInventory(
  query: Query,
  own: Own[],
  name: string,
): Inventory | undefined {
  const inner = subqueryOf(query, own);
  if (inner === undefined) {
    if (name === "balance") return { kind: "balance", own };
    return name === "account_balance" ? UNCHECKED : undefined;
  }
  const read = subqueryColumn(inner, name);
  if (read === undefined) return undefined;
  return read === "passed"
    ? columnInventory(query, inner, name)
    : inventoryOf(query, inner, read);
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
