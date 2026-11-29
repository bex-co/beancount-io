import BigNumber from "bignumber.js";

/**
 * The transaction tolerance options both engines read, shared by the
 * bulk-entries balance precheck (`features/ledger/utils/transaction-balance`)
 * and the sellgains augmentation (`./sell-gains`): each mirrors stock
 * Beancount's `core/interpolate.infer_tolerances` (beancount 3.2.3), which the
 * WASM engine also implements.
 *
 * - `option "tolerance_multiplier" "<decimal>"` (default 0.5): an inferred
 *   half-unit is the posting's last digit times this. The deprecated
 *   `inferred_tolerance_multiplier` is its alias: stock renames and applies
 *   it, last declaration winning across both spellings. A value the engines
 *   reject (surrounding spaces, empty, `NaN`, `Infinity`, `abc`) leaves the
 *   previous value — or the default — in place, as stock's failed conversion
 *   returns before it stores.
 * - `option "infer_tolerance_from_cost" "<value>"` (default false): stock
 *   reads `true` or `on` in any case, or `1`, as true and every other value
 *   as false, with no error (`grammar.py` `option()`); the engine receives
 *   the value rewritten just so (`./parseable-files`).
 */

export const DEFAULT_TOLERANCE_MULTIPLIER = new BigNumber(0.5);

/** Stock's `MAXIMUM_TOLERANCE`: each cost/price leg contributes at most this. */
const MAXIMUM_TOLERANCE = new BigNumber(0.5);

/**
 * Decimals implied by a literal (`"124.6845"` → 4, `"10"` → 0), as Beancount
 * reads its `Decimal` exponent. A leading `+` and a bare `.5` carry their
 * fraction's precision (`"+100.00"` → 2, `".50"` → 2) — they are not whole
 * numbers.
 */
export function impliedDecimals(literal: string): number {
  const match = /^[+-]?(?:\d+(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(
    literal.trim(),
  );
  if (!match) return 0;
  const frac = match[1] ?? match[2] ?? "";
  const exp = match[3] !== undefined ? Number(match[3]) : 0;
  return Math.max(0, frac.length - exp);
}

/** One posting's contribution to the tolerance inference. */
export type ToleranceRow = {
  units?: { number: string; currency: string } | null;
  /** A per-unit cost (`{}`): each present number widens the cost's currency. */
  cost?: { numbers: string[]; currency: string } | null;
  /** Per-unit (`@`) and total (`@@`) prices: each widens its own currency. */
  prices?: readonly { number: string; currency: string }[];
};

/**
 * Stock's inferred tolerances without the `inferred_tolerance_default`
 * seeding, which each caller resolves its own way: per currency the largest
 * of the units-derived half-units and, when `fromCost`, the summed
 * cost/price shares (`min(units share × cost, 0.5)` per leg). Units-keyed, as
 * stock keys them — a priced posting's decimals widen the units currency,
 * never the weight's. Whole-number units imply nothing, cost shares
 * included.
 */
export function inferPostingTolerances(
  rows: readonly ToleranceRow[],
  multiplier: BigNumber,
  fromCost: boolean,
): Map<string, BigNumber> {
  const found = new Map<string, BigNumber>();
  const costSums = new Map<string, BigNumber>();
  const bump = (
    table: Map<string, BigNumber>,
    currency: string,
    candidate: BigNumber,
  ) => {
    const best = table.get(currency);
    if (best === undefined || candidate.isGreaterThan(best))
      table.set(currency, candidate);
  };
  for (const row of rows) {
    const units = row.units;
    if (units === undefined || units === null) continue;
    const places = impliedDecimals(units.number);
    if (places === 0) continue;
    const share = new BigNumber(10).pow(-places).times(multiplier);
    bump(found, units.currency, share);
    if (!fromCost) continue;
    const widen = (currency: string, numbers: readonly string[]) => {
      // Stock starts a cost leg at the cap and takes the minimum with each
      // present number's share, so a numberless cost spec still widens. A
      // malformed number never widens (never a NaN that compares false).
      let part = MAXIMUM_TOLERANCE;
      for (const number of numbers) {
        // bignumber.js 11 throws on malformed strings; either way the
        // number is never allowed to widen.
        let amount: BigNumber;
        try {
          amount = new BigNumber(number);
        } catch {
          continue;
        }
        if (!amount.isFinite()) continue;
        part = BigNumber.min(part, share.times(amount));
      }
      costSums.set(
        currency,
        (costSums.get(currency) ?? new BigNumber(0)).plus(part),
      );
    };
    if (row.cost !== undefined && row.cost !== null)
      widen(row.cost.currency, row.cost.numbers);
    for (const price of row.prices ?? []) widen(price.currency, [price.number]);
  }
  for (const [currency, sum] of costSums) bump(found, currency, sum);
  return found;
}

const lineOption = (names: string) =>
  new RegExp(`^\\s*option\\s+"(?:${names})"\\s+"([^"]*)"\\s*(;.*)?$`);

/**
 * The effective `tolerance_multiplier` read from the entry point's text: the
 * last valid declaration wins across both spellings, an invalid one keeps
 * the previous value, and no valid one reads the default 0.5. The value
 * grammar mirrors the engine's (unsigned/leading-`+`/negative decimals,
 * underscores between digits, exponents, a bare `.5` or trailing-dot `5.`);
 * anything else — spaces, empty, `NaN`, `Infinity`, `abc` — is not a value.
 */
export function scanToleranceMultiplier(
  contents: readonly string[],
): BigNumber {
  const pattern = lineOption(
    "tolerance_multiplier|inferred_tolerance_multiplier",
  );
  const valid =
    /^[+-]?(?:\d[\d_]*(?:\.(?:\d[\d_]*)?)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?$/;
  let multiplier = DEFAULT_TOLERANCE_MULTIPLIER;
  for (const content of contents) {
    for (const line of content.split("\n")) {
      const value = pattern.exec(line)?.[1];
      if (value === undefined || !valid.test(value)) continue;
      const parsed = new BigNumber(value.replace(/_/g, ""));
      if (parsed.isFinite()) multiplier = parsed;
    }
  }
  return multiplier;
}

/** `infer_tolerance_from_cost` as Beancount reads it; the last one wins. */
export function scanInferToleranceFromCost(
  contents: readonly string[],
): boolean {
  const pattern = lineOption("infer_tolerance_from_cost");
  let fromCost = false;
  for (const content of contents) {
    for (const line of content.split("\n")) {
      const value = pattern.exec(line)?.[1];
      if (value === undefined) continue;
      fromCost =
        value === "1" ||
        value.toLowerCase() === "true" ||
        value.toLowerCase() === "on";
    }
  }
  return fromCost;
}
