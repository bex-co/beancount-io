import BigNumber from "bignumber.js";
import { withStockLines } from "./stock-lines";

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
 * How stock aggregates one currency's tolerances (`infer_tolerances`' `mode`):
 * the largest, or under `use_precise_interpolation` the smallest when it
 * rounds an interpolated number (w31-routine/199).
 */
export type ToleranceMode = "max" | "min";

const prevails = (
  mode: ToleranceMode,
  candidate: BigNumber,
  best: BigNumber,
) =>
  mode === "max" ? candidate.isGreaterThan(best) : candidate.isLessThan(best);

/**
 * Stock's inferred tolerances without the `inferred_tolerance_default`
 * seeding, which each caller resolves its own way: per currency the largest
 * (`mode` `min`: the smallest) of the units-derived half-units and, when
 * `fromCost`, the summed cost/price shares (`min(units share × cost, 0.5)`
 * per leg). Units-keyed, as stock keys them — a priced posting's decimals
 * widen the units currency, never the weight's. Whole-number units imply
 * nothing, cost shares included.
 */
export function inferPostingTolerances(
  rows: readonly ToleranceRow[],
  multiplier: BigNumber,
  fromCost: boolean,
  mode: ToleranceMode = "max",
): Map<string, BigNumber> {
  const found = new Map<string, BigNumber>();
  const costSums = new Map<string, BigNumber>();
  const bump = (
    table: Map<string, BigNumber>,
    currency: string,
    candidate: BigNumber,
  ) => {
    const best = table.get(currency);
    if (best === undefined || prevails(mode, candidate, best))
      table.set(currency, candidate);
  };
  for (const row of rows) {
    const units = row.units;
    if (units === undefined || units === null) continue;
    const places = impliedDecimals(units.number);
    if (places === 0) continue;
    const share = multiplier.shiftedBy(-places);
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

/** `option "inferred_tolerance_default"`: a currency, or `*`, to its tolerance. */
export type ToleranceDefaults = ReadonlyMap<string, BigNumber>;

/**
 * A currency's tolerance as stock resolves it from the two sources: the
 * largest implied value, raised to the currency's own default (`mode` `min`:
 * the smallest, lowered to it); a currency with none implied takes its own
 * default, else the `*` default, else zero. The `*` default is a fallback
 * only: it never widens a currency the transaction implies one for.
 */
export function resolvedTolerance(
  currency: string,
  implied: BigNumber | undefined,
  defaults: ToleranceDefaults,
  mode: ToleranceMode = "max",
): BigNumber {
  const own = defaults.get(currency);
  if (implied === undefined) {
    return own ?? defaults.get("*") ?? new BigNumber(0);
  }
  if (own === undefined) return implied;
  return mode === "max"
    ? BigNumber.max(implied, own)
    : BigNumber.min(implied, own);
}

/**
 * Each line of `contents`, without a CRLF line's `\r`: a pattern below ends
 * its line at the text's end, so on `… "USD:0.01" ; note<CR>` the comment
 * stopped short of it and the option read as absent, where stock reads the
 * `\r` as a blank (w31-routine/403).
 */
function* linesOf(contents: readonly string[]): Generator<string> {
  for (const content of contents) yield* content.split(/\r?\n/u);
}

const INFERRED_TOLERANCE_DEFAULT = withStockLines(
  /^\s*option\s+"inferred_tolerance_default"\s+"([^"]+)"\s*(;.*)?$/,
);

/**
 * Scan raw file contents for `option "inferred_tolerance_default"
 * "<CURRENCY>:<tolerance>"` declarations, Beancount lexer semantics (quoted
 * name and value). Each adds one currency (or `*`); a later one for the same
 * currency wins. A bare number is not Beancount syntax, and both engines
 * report and ignore it, so it is ignored here too. Both engines honor an
 * option only in the entry point, so the caller passes that file's text alone
 * (w31-routine/103).
 */
export function scanInferredToleranceDefaults(
  contents: readonly string[],
): ToleranceDefaults {
  const defaults = new Map<string, BigNumber>();
  for (const line of linesOf(contents)) {
    const value = INFERRED_TOLERANCE_DEFAULT.exec(line)?.[1];
    const entry =
      value === undefined
        ? null
        : /^\s*([^:\s]+)\s*:\s*(\d+(?:\.\d*)?|\.\d+)\s*$/.exec(value);
    if (entry) defaults.set(entry[1], new BigNumber(entry[2]));
  }
  return defaults;
}

const lineOption = (names: string) =>
  withStockLines(
    new RegExp(`^\\s*option\\s+"(?:${names})"\\s+"([^"]*)"\\s*(;.*)?$`),
  );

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
  for (const line of linesOf(contents)) {
    const value = pattern.exec(line)?.[1];
    if (value === undefined || !valid.test(value)) continue;
    const parsed = new BigNumber(value.replace(/_/g, ""));
    if (parsed.isFinite()) multiplier = parsed;
  }
  return multiplier;
}

/**
 * `use_precise_interpolation` as Beancount reads it (`1`, `true` or `yes` in
 * any case, `options_validate_boolean`); the last one wins.
 */
export function scanUsePreciseInterpolation(
  contents: readonly string[],
): boolean {
  const pattern = lineOption("use_precise_interpolation");
  let precise = false;
  for (const line of linesOf(contents)) {
    const value = pattern.exec(line)?.[1];
    if (value !== undefined) {
      precise = ["1", "true", "yes"].includes(value.toLowerCase());
    }
  }
  return precise;
}

/** `infer_tolerance_from_cost` as Beancount reads it; the last one wins. */
export function scanInferToleranceFromCost(
  contents: readonly string[],
): boolean {
  const pattern = lineOption("infer_tolerance_from_cost");
  let fromCost = false;
  for (const line of linesOf(contents)) {
    const value = pattern.exec(line)?.[1];
    if (value === undefined) continue;
    fromCost =
      value === "1" ||
      value.toLowerCase() === "true" ||
      value.toLowerCase() === "on";
  }
  return fromCost;
}
