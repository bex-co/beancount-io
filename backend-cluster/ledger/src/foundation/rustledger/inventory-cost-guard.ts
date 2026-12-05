import type { QueryResult } from "@rustledger/wasm";
import BigNumber from "bignumber.js";
import {
  applyEdits,
  columnName,
  type Edit,
  lower,
  type Own,
  type Query,
  selectItems,
  selectScopes,
  splitAtCommas,
  subqueryColumn,
  subqueryOf,
  unwrapped,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * `cost()` of an inventory (w23/012, w31/358).
 *
 * rustledger 0.24.0 returns `cost(<inventory>)` as one bare Amount: the cost
 * of every position added up under the currency of the inventory's first
 * position, a position that has netted to zero included. Stock beanquery
 * returns an inventory, one amount per currency. So `cost(balance)` of
 * `400.00 EUR, 670.00 USD` reads `1070.00 EUR`, and a USD balance whose
 * first position is an emptied VACHR reads `855.83 VACHR`. The Amount is right
 * only when every position that still holds units costs in the currency the
 * first position names.
 *
 * Each `cost(…)` whose argument is an inventory is checked against a probe the
 * engine answers per currency, and the query is refused, naming
 * `sum(cost(position))`, when any row's answer would be wrong. A guard, not a
 * rewrite: the user's query is never answered with another query's rows.
 *
 * - `cost(sum(X))`, X a posting's value (`position`, `units(position)`): the
 *   SELECT holding it runs again on its own with `sum(cost(X))` added to its
 *   items, the same groups with one inventory each, its positions in the
 *   engine's order. A `PIVOT BY` is left out of that run, so it checks the
 *   groups the pivot spreads.
 * - `balance`, or `first(balance)` / `last(balance)`: a row's balance is the
 *   sum of the postings up to it, so `cost(position)` over the SELECT's own
 *   FROM and WHERE, in the engine's order, gives each running balance's cost
 *   per currency. Every one is checked, whichever rows the query shows.
 * - Any other inventory argument has no such probe and is refused as it
 *   stands: `units(…)`, `value(…)`, `convert(…)` or `filter_currency(…)` of
 *   one, `sum(balance)`, the engine's `account_balance`, or a subquery's
 *   column that is an inventory.
 *
 * Remove once the engine costs an inventory per currency; the live checks in
 * `scripts/verify-rustledger.ts` show when.
 */

/** A `cost(…)` argument that is an inventory, and how it can be checked. */
type Inventory =
  | { kind: "sum"; own: Own[]; of: Own[] }
  | { kind: "balance"; own: Own[] }
  | { kind: "unchecked" };

type CostCall = { text: string; inventory: Inventory };

const UNCHECKED: Inventory = { kind: "unchecked" };

/** Functions that return an inventory when their first argument is one. */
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

const isInventory = (cell: unknown): cell is { positions: unknown[] } =>
  Array.isArray((cell as { positions?: unknown } | null)?.positions);

/**
 * The query error for a `cost(…)` of an inventory whose answer would add
 * several currencies under one currency's name, or `undefined`. Runs only
 * after the query itself answered, and only queries with such a call pay for
 * a probe.
 */
export function collapsedInventoryCostError(
  query: string,
  result: QueryResult,
  run: (query: string) => QueryResult,
): QueryResult | undefined {
  if (!/\bcost\s*\(/i.test(query)) return undefined;
  if (failed(result)) return undefined;
  const tokens = tokenize(query);
  if (tokens === undefined) return undefined;
  const significant = tokens.filter((token) => token.kind !== "space");
  const parsed: Query = { scopes: selectScopes(significant), significant };
  const calls = inventoryCosts(query, parsed);
  if (calls.length === 0) return undefined;
  const unchecked = calls.find((call) => call.inventory.kind === "unchecked");
  if (unchecked !== undefined) return refusal(unchecked.text, false);
  for (const own of new Set(
    calls.flatMap(({ inventory }) =>
      inventory.kind === "sum" ? [inventory.own] : [],
    ),
  )) {
    const sums = calls.flatMap(({ text, inventory }) =>
      inventory.kind === "sum" && inventory.own === own
        ? [{ text, of: inventory.of }]
        : [],
    );
    const wrong = wrongSum(query, own, sums, run);
    if (wrong !== undefined) return wrong;
  }
  for (const own of new Set(
    calls.flatMap(({ inventory }) =>
      inventory.kind === "balance" ? [inventory.own] : [],
    ),
  )) {
    const call = calls.find(
      ({ inventory }) => inventory.kind === "balance" && inventory.own === own,
    ) as CostCall;
    const correct = balancesCorrect(query, own, run);
    if (correct !== true) return refusal(call.text, correct === false);
  }
  return undefined;
}

/** Every `cost(…)` call, in every SELECT, whose argument is an inventory. */
function inventoryCosts(query: string, parsed: Query): CostCall[] {
  const calls: CostCall[] = [];
  for (const { own } of parsed.scopes) {
    own.forEach((entry, at) => {
      if (
        lower(entry.token) !== "cost" ||
        own[at + 1]?.token.text !== "(" ||
        own[at - 1]?.token.text === "."
      ) {
        return;
      }
      const end = closeAt(own, at + 1);
      const call = end === -1 ? undefined : callOf(own.slice(at, end + 1));
      const [argument] = call?.args ?? [];
      if (call?.args.length !== 1 || argument === undefined) return;
      const inventory = argumentInventory(parsed, own, argument, entry.clause);
      if (inventory === undefined) return;
      const close = own[end]?.token.end as number;
      calls.push({ text: query.slice(entry.token.start, close), inventory });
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

/** The function name and arguments when the expression is one call. */
function callOf(expr: Own[]): { name: string; args: Own[][] } | undefined {
  const [head, open] = expr;
  const close = expr[expr.length - 1];
  if (
    expr.length < 3 ||
    head?.token.kind !== "word" ||
    open?.token.text !== "(" ||
    close?.token.text !== ")"
  ) {
    return undefined;
  }
  const body = expr.slice(2, -1);
  if (!body.every((entry) => entry.rel > open.rel)) return undefined;
  return { name: lower(head.token), args: splitAtCommas(body, open.rel + 1) };
}

/**
 * The inventory a `cost(…)` argument is. In `GROUP BY`, `HAVING`, `ORDER BY`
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
  const picksRow = call.name === "first" || call.name === "last";
  return picksRow && of.kind === "balance" ? of : UNCHECKED;
}

/**
 * The inventory the column `name` is in the SELECT's rows: the running
 * `balance`, or over a `FROM (SELECT …)`, an inventory the subquery hands on.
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
  const of =
    read === "passed"
      ? columnInventory(query, inner, name)
      : inventoryOf(query, inner, read);
  return of && UNCHECKED;
}

/**
 * The refusal for the first `cost(sum(X))` of one SELECT that is wrong in a
 * group, or `undefined`: that SELECT, run on its own with `sum(cost(X))` added
 * to its items for each.
 */
function wrongSum(
  query: string,
  own: Own[],
  sums: { text: string; of: Own[] }[],
  run: (query: string) => QueryResult,
): QueryResult | undefined {
  const first = own[0] as Own;
  const start = first.token.start;
  const lastItem = own.filter((entry) => entry.clause === "select").pop();
  const pivot = own.filter((entry) => entry.clause === "pivot");
  const at = (lastItem ?? first).token.end - start;
  const added = sums.map(({ of }) => `, sum(cost(${textOf(query, of)}))`);
  const edits: Edit[] = [{ start: at, end: at, text: added.join("") }];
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
  const probe = run(applyEdits(query.slice(start, end), edits));
  if (failed(probe)) return refusal((sums[0] as { text: string }).text, false);
  const offset = probe.columns.length - sums.length;
  const wrong = sums.find((_, index) =>
    probe.rows.some((row) => {
      const cell = row[offset + index];
      return isInventory(cell) && !oneLabel(cell.positions);
    }),
  );
  return wrong && refusal(wrong.text, true);
}

/**
 * Whether the running balance of one SELECT costs in one currency, the one
 * its first posting names, at every row: `cost(position)` over its rows.
 * `undefined` when that run fails.
 */
function balancesCorrect(
  query: string,
  own: Own[],
  run: (query: string) => QueryResult,
): boolean | undefined {
  const rows = own.filter(
    (entry) => entry.clause === "from" || entry.clause === "where",
  );
  const [from] = rows;
  const last = rows[rows.length - 1];
  const probe = run(
    from === undefined || last === undefined
      ? "SELECT cost(position)"
      : `SELECT cost(position) ${query.slice(from.token.start, last.token.end)}`,
  );
  if (failed(probe)) return undefined;
  const running = new Map<string, BigNumber>();
  let label: string | undefined;
  for (const [cell] of probe.rows) {
    const amount = cell as { number?: unknown; currency?: unknown } | null;
    if (
      typeof amount?.number !== "string" ||
      typeof amount.currency !== "string"
    ) {
      continue;
    }
    label ??= amount.currency;
    const total = (running.get(amount.currency) ?? new BigNumber(0)).plus(
      amount.number,
    );
    running.set(amount.currency, total);
    for (const [currency, number] of running) {
      if (currency !== label && !number.isZero()) return false;
    }
  }
  return true;
}

/**
 * Whether the engine's one Amount for these positions is right: every
 * position that holds units is in the currency of the first, which names it.
 */
function oneLabel(positions: unknown[]): boolean {
  const currencyOf = (position: unknown) =>
    (position as { units?: { currency?: unknown } }).units?.currency;
  const label = currencyOf(positions[0]);
  return positions.every((position) => {
    const number = (position as { units?: { number?: unknown } }).units?.number;
    return (
      currencyOf(position) === label ||
      (typeof number === "string" && new BigNumber(number).isZero())
    );
  });
}

function textOf(query: string, expr: Own[]): string {
  const first = expr[0];
  const last = expr[expr.length - 1];
  return first === undefined || last === undefined
    ? ""
    : query.slice(first.token.start, last.token.end);
}

function failed(result: QueryResult): boolean {
  return result.errors.some((error) => error.severity === "error");
}

function refusal(call: string, checked: boolean): QueryResult {
  const reason = checked
    ? `${call} holds more than one currency here (one that has netted to zero counts, as it would still name the result)`
    : `${call} is the cost of an inventory this query engine cannot check`;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `${reason}, and this query engine returns that cost as one amount: every currency's cost added up under a single currency's name. Use sum(cost(position)), which returns one amount per currency (GROUP BY account for one row per account).`,
        code: null,
        phase: "query",
        hint: `Replace ${call} with sum(cost(position)).`,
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
