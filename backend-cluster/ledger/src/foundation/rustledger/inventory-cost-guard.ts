import type { QueryResult } from "@rustledger/wasm";
import BigNumber from "bignumber.js";
import {
  type Own,
  type Query,
  selectScopes,
  textOf,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";
import {
  failed,
  type InventoryCall,
  inventoryCalls,
  isInventory,
  probeGroups,
  probeRows,
} from "./inventory-calls";

/**
 * `cost()` of an inventory (w23-routine/012, w31-routine/358).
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
 * - A subquery's column that is one of those is checked on the subquery's
 *   own groups or rows (w31-routine/360).
 * - Any other inventory argument has no such probe and is refused as it
 *   stands: `units(…)`, `value(…)`, `convert(…)`, `filter_currency(…)` or
 *   `coalesce(…)` of one, `sum(balance)`, the engine's `account_balance`, or
 *   an alias.
 *
 * Remove once the engine costs an inventory per currency; the live checks in
 * `scripts/verify-rustledger.ts` show when.
 */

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
  const calls: InventoryCall[] = inventoryCalls(parsed, "cost").filter(
    ({ argCount }) => argCount === 1,
  );
  if (calls.length === 0) return undefined;
  // Every other inventory call can hold several currencies.
  const unchecked = calls.find(
    ({ inventory }) => inventory.kind === "unchecked",
  );
  if (unchecked !== undefined) {
    return refusal(query.slice(unchecked.start, unchecked.end), false);
  }
  for (const own of new Set(
    calls.flatMap(({ inventory }) =>
      inventory.kind === "sum" ? [inventory.own] : [],
    ),
  )) {
    const sums = calls.flatMap((call) =>
      call.inventory.kind === "sum" && call.inventory.own === own
        ? [{ call, of: call.inventory.of }]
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
    ) as InventoryCall;
    const correct = balancesCorrect(query, own, run);
    if (correct !== true) {
      return refusal(query.slice(call.start, call.end), correct === false);
    }
  }
  return undefined;
}

/**
 * The refusal for the first `cost(sum(X))` of one SELECT that is wrong in a
 * group, or `undefined`: that SELECT, run on its own with `sum(cost(X))` added
 * to its items for each.
 */
function wrongSum(
  query: string,
  own: Own[],
  sums: { call: InventoryCall; of: Own[] }[],
  run: (query: string) => QueryResult,
): QueryResult | undefined {
  const added = sums.map(({ of }) => `sum(cost(${textOf(query, of)}))`);
  const probe = probeGroups(query, own, added, run);
  if (failed(probe)) {
    const first = (sums[0] as { call: InventoryCall }).call;
    return refusal(query.slice(first.start, first.end), false);
  }
  const offset = probe.columns.length - sums.length;
  const wrong = sums.find((_, index) =>
    probe.rows.some((row) => {
      const cell = row[offset + index];
      return isInventory(cell) && !oneLabel(cell.positions);
    }),
  );
  return wrong && refusal(query.slice(wrong.call.start, wrong.call.end), true);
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
  const probe = probeRows(query, own, ["cost(position)"], run);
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
 * An inventory with no positions holds no units, so it is right too: a group
 * whose costs add up to nothing (a `{0 USD}` lot, an account of `0 USD`
 * postings) costs `()` in stock as here (w5/1450).
 */
function oneLabel(positions: unknown[]): boolean {
  if (positions.length === 0) return true;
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
