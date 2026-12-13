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
  isLotFree,
  probeGroups,
  probeRows,
} from "./inventory-calls";

/**
 * `value()` of an inventory (w31-routine/360).
 *
 * Stock beanquery values an inventory position by position
 * (`beancount.core.convert.get_value`): a position held at cost becomes its
 * market value in its cost currency, and every other position keeps its
 * units. rustledger 0.24.0 values an inventory that holds a lot by converting
 * every position it can price into the cost currency of one lot it holds. So
 * `value(sum(position))` of `670.00 USD, 400.00 EUR, 2 QAVTI {150.00 USD}`
 * reads `1510.0000 USD` where stock reads `(1070.00 USD, 400.00 EUR)`, and
 * an inventory with lots in two cost currencies reads in one of them.
 * `value(position)` is right, so `sum(value(position))` answers as stock does.
 *
 * Each `value(…)` of an inventory, with or without a date, is checked against
 * a probe the engine answers position by position, and the query is refused,
 * naming `sum(value(position))`, when any row's answer would differ. A guard,
 * not a rewrite: the user's query is never answered with another query's rows.
 *
 * - `value(sum(X))`, X a posting's value: the SELECT holding the sum runs
 *   again on its own with `value(sum(X))` and `sum(value(X))` added, and the
 *   two must agree in every group (a `PIVOT BY` left out).
 * - `balance`, or `first(balance)` / `last(balance)`: `value(balance)` and
 *   `value(position)` over the SELECT's own FROM and WHERE, in the engine's
 *   order; every running balance must be the running sum of its positions'
 *   values, whichever rows the query shows.
 * - A subquery's column that is one of those is checked on the subquery's own
 *   groups or rows.
 * - `units(…)`, `value(…)` and `convert(…)` of an inventory — and any
 *   `coalesce(…)` whose inventory arguments are all such lot-free inventories —
 *   hold no lot, so their value is left alone, and so is the engine's
 *   `value(…, 'USD')`, a conversion stock does not have (`value-target-guard.ts`).
 * - Any other inventory argument has no such probe and is refused as it
 *   stands: `filter_currency(…)`, `min(…)` or `coalesce(…)` carrying any
 *   lot-bearing inventory, `sum(balance)`, the engine's `account_balance`, or
 *   an alias.
 *
 * A date argument that names no column (`2026-08-31`, `today()`) is kept in
 * the probe. One that does (`date`, `max(date)`) varies by row, so the probe
 * prices at the latest prices instead: the engine converts a currency only
 * through a price, and the latest prices hold every pair ever priced, so a
 * probe that finds no conversion there clears every date.
 *
 * Remove once the engine values an inventory position by position; the live
 * checks in `scripts/verify-rustledger.ts` show when.
 */

type ValueCall = InventoryCall & {
  /** The date argument, when it names no column; `""` otherwise. */
  date: string;
};

/**
 * The query error for a `value(…)` of an inventory whose answer would
 * convert a currency held without a cost, or `undefined`. Runs only after the
 * query itself answered, and only queries with such a call pay for a probe.
 */
export function convertedInventoryValueError(
  query: string,
  result: QueryResult,
  run: (query: string) => QueryResult,
): QueryResult | undefined {
  if (!/\bvalue\s*\(/i.test(query)) return undefined;
  if (failed(result)) return undefined;
  const tokens = tokenize(query);
  if (tokens === undefined) return undefined;
  const significant = tokens.filter((token) => token.kind !== "space");
  const parsed: Query = { scopes: selectScopes(significant), significant };
  const calls = valueCalls(query, parsed);
  if (calls.length === 0) return undefined;
  const unchecked = calls.find(
    ({ inventory }) => inventory.kind === "unchecked",
  );
  if (unchecked !== undefined) return refusal(query, unchecked, false);
  for (const own of ownsOf(calls, "sum")) {
    const wrong = wrongSum(query, own, ofKind(calls, "sum", own), run);
    if (wrong !== undefined) return wrong;
  }
  for (const own of ownsOf(calls, "balance")) {
    const wrong = wrongBalance(query, own, ofKind(calls, "balance", own), run);
    if (wrong !== undefined) return wrong;
  }
  return undefined;
}

/**
 * Every one-argument `value(…)` of an inventory and every `value(…, date)`,
 * but those of an inventory that holds no lot.
 */
function valueCalls(query: string, parsed: Query): ValueCall[] {
  return inventoryCalls(parsed, "value").flatMap((call) => {
    if (call.argCount > 2 || isLotFree(call.inventory)) return [];
    const second = call.secondArg;
    if (second === undefined) return [{ ...call, date: "" }];
    const { own, lo, hi } = second;
    // A currency target: the engine's own conversion, not stock's value().
    if (hi - lo === 1 && own[lo]?.token.kind === "string") return [];
    const date = namesNoColumn(own, lo, hi) ? spanText(query, own, lo, hi) : "";
    return [{ ...call, date }];
  });
}

/** Whether every word of a span names a function it calls. */
function namesNoColumn(own: Own[], lo: number, hi: number): boolean {
  for (let at = lo; at < hi; at += 1) {
    const { token } = own[at] as Own;
    if (
      token.kind === "word" &&
      (at + 1 >= hi || own[at + 1]?.token.text !== "(")
    ) {
      return false;
    }
  }
  return true;
}

/** The text of `query` spanned by `own[lo .. hi)`, as written. */
function spanText(query: string, own: Own[], lo: number, hi: number): string {
  return lo >= hi
    ? ""
    : query.slice((own[lo] as Own).token.start, (own[hi - 1] as Own).token.end);
}

/** The SELECTs whose `kind` inventories the calls read. */
function ownsOf(calls: ValueCall[], kind: "sum" | "balance"): Set<Own[]> {
  return new Set(
    calls.flatMap(({ inventory }) =>
      inventory.kind === kind ? [inventory.own] : [],
    ),
  );
}

/** The calls that read a `kind` inventory of the SELECT `own`. */
function ofKind(
  calls: ValueCall[],
  kind: "sum" | "balance",
  own: Own[],
): ValueCall[] {
  return calls.filter(
    ({ inventory }) => inventory.kind === kind && inventory.own === own,
  );
}

/**
 * The refusal for the first `value(sum(X))` of one SELECT whose value differs
 * from `sum(value(X))` in a group, or `undefined`.
 */
function wrongSum(
  query: string,
  own: Own[],
  calls: ValueCall[],
  run: (query: string) => QueryResult,
): QueryResult | undefined {
  const items = calls.flatMap(({ inventory, date }) => {
    const of = inventory.kind === "sum" ? textOf(query, inventory.of) : "";
    const at = date === "" ? "" : `, ${date}`;
    return [`value(sum(${of})${at})`, `sum(value(${of}${at}))`];
  });
  const probe = probeGroups(query, own, items, run);
  if (failed(probe)) return refusal(query, calls[0] as ValueCall, false);
  const offset = probe.columns.length - items.length;
  const wrong = calls.find((_, index) =>
    probe.rows.some(
      (row) =>
        !sameTotals(
          totals(row[offset + 2 * index]),
          totals(row[offset + 2 * index + 1]),
        ),
    ),
  );
  return wrong && refusal(query, wrong, true);
}

/**
 * The refusal for the first `value(balance)` of one SELECT whose running
 * balance, at some row, is valued otherwise than the sum of its postings'
 * values, or `undefined`.
 */
function wrongBalance(
  query: string,
  own: Own[],
  calls: ValueCall[],
  run: (query: string) => QueryResult,
): QueryResult | undefined {
  const dates = [...new Set(calls.map(({ date }) => date))];
  const items = dates.flatMap((date) => {
    const at = date === "" ? "" : `, ${date}`;
    return [`value(balance${at})`, `value(position${at})`];
  });
  const probe = probeRows(query, own, items, run);
  if (failed(probe)) return refusal(query, calls[0] as ValueCall, false);
  const wrong = dates.findIndex((_, index) => {
    const running = new Map<string, BigNumber>();
    return probe.rows.some((row) => {
      addTo(running, row[2 * index + 1]);
      return !sameTotals(totals(row[2 * index]), running);
    });
  });
  if (wrong === -1) return undefined;
  const call = calls.find(({ date }) => date === dates[wrong]) as ValueCall;
  return refusal(query, call, true);
}

/** An Amount or inventory cell's amounts, added up per currency. */
function totals(cell: unknown): Map<string, BigNumber> {
  const sums = new Map<string, BigNumber>();
  addTo(sums, cell);
  return sums;
}

/** Adds an Amount or inventory cell's amounts into `sums`. */
function addTo(sums: Map<string, BigNumber>, cell: unknown): void {
  const amounts = isInventory(cell)
    ? cell.positions.map((position) => (position as { units?: unknown }).units)
    : [cell];
  for (const amount of amounts) {
    const { number, currency } = (amount ?? {}) as {
      number?: unknown;
      currency?: unknown;
    };
    if (typeof number !== "string" || typeof currency !== "string") continue;
    sums.set(currency, (sums.get(currency) ?? new BigNumber(0)).plus(number));
  }
}

/**
 * Whether two sets of totals agree in every currency, a missing one reading
 * zero. The engine keeps 28 significant digits, so a price it inverted can
 * round a merged lot's value apart from its postings' in the last of them.
 */
function sameTotals(
  a: Map<string, BigNumber>,
  b: Map<string, BigNumber>,
): boolean {
  const zero = new BigNumber(0);
  return [...new Set([...a.keys(), ...b.keys()])].every((currency) => {
    const x = a.get(currency) ?? zero;
    const y = b.get(currency) ?? zero;
    const scale = BigNumber.max(x.abs(), y.abs()).times("1e-20");
    return x.minus(y).abs().lte(scale);
  });
}

function refusal(
  query: string,
  call: ValueCall,
  checked: boolean,
): QueryResult {
  const text = query.slice(call.start, call.end);
  const fix =
    call.date === ""
      ? "sum(value(position))"
      : `sum(value(position, ${call.date}))`;
  const reason = checked
    ? `${text} holds a lot at cost beside another currency here`
    : `${text} is the value of an inventory this query engine cannot check`;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `${reason}, and this query engine values an inventory that holds a lot by converting every currency it can price into that lot's cost currency, where Beancount values only the positions held at cost and keeps every other currency as it is. Use ${fix}, which values each position on its own (GROUP BY account for one row per account).`,
        code: null,
        phase: "query",
        hint: `Replace ${text} with ${fix}.`,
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
