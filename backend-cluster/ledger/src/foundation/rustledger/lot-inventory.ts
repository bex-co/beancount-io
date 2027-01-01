import BigNumber from "bignumber.js";
import type { PostingJson } from "@rustledger/wasm";
import type { PriceMap } from "./price-map";
import { perUnitFromTotalCost, perUnitFromTotalCostString } from "./total-cost";
import {
  normalizeEnginePerUnit,
  withDecimalContext,
  writtenScale,
} from "./decimal-context";

/**
 * A cost-lot-aware inventory + Fava's three valuation reducers, ported from
 * `fava/core/conversion.py` (`get_cost` / `get_market_value` / `convert_position`).
 *
 * ## Why this exists
 *
 * The balance accumulators (`interval-series.ts`, `account-tree.ts`) used to sum
 * posting units into a plain `currency -> amount` map, discarding each lot's
 * COST before valuation. That is correct for cash and for `units`, but it makes
 * two Fava valuations impossible:
 *
 *   - **`at_value` (`get_market_value`)** — when a held-at-cost position has NO
 *     market price at the valuation date, Fava falls back to its COST value
 *     (`units × cost`), NOT the raw units. `10 HOOL {10 USD}` with no HOOL price
 *     values to `100 USD`, not `10 HOOL`. Without the lot's cost that fallback is
 *     unreachable.
 *   - **currency conversion (`convert_position`)** — when there is no direct
 *     `units.currency → target` price but the position is held at cost in a THIRD
 *     currency, Fava converts via the cost currency (`units → cost.ccy → target`).
 *     Without the lot's cost currency that two-hop is unreachable.
 *
 * So the accumulators keep positions (units + per-unit cost) and reduce them
 * here, one lot at a time, exactly as Fava's `Inventory.reduce(...)` does.
 */

const Amount = BigNumber.clone({
  DECIMAL_PLACES: 28,
  ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN,
});

/** A held position lot: net units in `currency`, at an optional per-unit cost. */
interface Lot {
  number: BigNumber;
  /** Decimal places the lot's units were written with, at their widest. */
  scale: number;
  currency: string;
  costNumber: BigNumber | null;
  /** Decimal places the per-unit cost was written with, at their widest. */
  costScale: number;
  costCurrency: string | null;
}

/** An amount, its currency, and the decimal places Python's `Decimal` keeps. */
type ValuedAmount = [currency: string, value: BigNumber, scale: number];

/** `withDecimalContext` lives in `decimal-context.ts`, shared with
 * `journal-running-balance.ts` and `time-clamp.ts`. */

/** `Decimal.__add__` under beancount's context: sum, then scale = max. */
function addDecimal(
  left: BigNumber,
  leftScale: number,
  right: BigNumber,
  rightScale: number,
): { value: BigNumber; scale: number } {
  return withDecimalContext(left.plus(right), Math.max(leftScale, rightScale));
}

/** `Decimal.__mul__` under beancount's context: product, then scale = sum. */
function mulDecimal(
  left: BigNumber,
  leftScale: number,
  right: BigNumber,
  rightScale: number,
): { value: BigNumber; scale: number } {
  return withDecimalContext(left.times(right), leftScale + rightScale);
}

/**
 * How an inventory is valued before display — Fava's conversion keywords. A bare
 * currency code (or comma list) is a `convert_position` target; the reserved
 * keywords select the cost-aware reducers. `units_by_cost` is ours, not
 * Fava's: raw units keyed by {@link unitsByCostKey}, so a client can tell
 * which units are held at a cost, in which currency, and which without one
 * (w4/m58).
 */
export type Conversion =
  | { kind: "units" }
  | { kind: "at_cost" }
  | { kind: "at_value" }
  | { kind: "units_by_cost" }
  | { kind: "currency"; targets: string[] };

/**
 * The `units_by_cost` key for units of `currency` held at a cost in
 * `costCurrency` — beancount's own `10 VTI {EUR}` notation — or `VTI {}`
 * for units held without a cost.
 */
export function unitsByCostKey(
  currency: string,
  costCurrency: string | null,
): string {
  return `${currency} {${costCurrency ?? ""}}`;
}

/**
 * Parse the legacy `target` string the accumulators receive into a
 * {@link Conversion}. The reserved keywords `units` / `at_cost` / `at_value`
 * select a cost-aware reducer; anything else is a currency code (or `,`-list).
 */
export function parseConversion(target: string): Conversion {
  if (target === "units") return { kind: "units" };
  if (target === "at_cost") return { kind: "at_cost" };
  if (target === "at_value") return { kind: "at_value" };
  if (target === "units_by_cost") return { kind: "units_by_cost" };
  return { kind: "currency", targets: target.split(",") };
}

/** `normalizeEnginePerUnit` lives in `decimal-context.ts`; the call site in
 * {@link bookedCostPerUnit} parses with `Amount` and reshapes its result. */

/**
 * The booked per-unit cost of a posting (number + currency), or `null` when the
 * posting is cost-less or the cost is unusable. `total`/`compound` costs are
 * reduced to their effective per-unit so valuation matches beancount's booked
 * per-unit `Cost` — `total / abs(units)` and `per_unit + total/abs(units)`
 * (`compute_cost_number` divides by the ABSOLUTE units: the sign of a
 * reduction lives in the units, so `-10 HOOL {{1000 USD}}` books at per-unit
 * `100` and values to `-1000`, not per-unit `-100` valuing to `+1000`). See
 * {@link perUnitFromTotalCost}.
 */
export function bookedCostPerUnit(
  posting: PostingJson,
): { number: BigNumber; currency: string; scale: number } | null {
  const cost = posting.cost;
  if (!cost || !cost.number || !cost.currency) return null;
  const n = cost.number;
  const unitsNumber = posting.units?.number;
  // The places a per-unit cost carries into a valued amount, as Python's
  // `Decimal` keeps them: as written, and for a total divided by the units the
  // exact quotient's ideal places (`1000.00 / 10` is `100.00`, w22/016).
  const resolvedScale = (total: string, perUnit: BigNumber): number =>
    Math.max(
      perUnit.decimalPlaces() ?? 0,
      writtenScale(perUnitFromTotalCostString(total, unitsNumber) ?? ""),
    );
  switch (n.kind) {
    case "per_unit":
      return {
        number: new Amount(n.value),
        currency: cost.currency,
        scale: writtenScale(n.value),
      };
    case "per_unit_from_total": {
      const normalized = normalizeEnginePerUnit({
        value: new Amount(n.per_unit),
        scale: writtenScale(n.per_unit),
      });
      return {
        number: normalized.value,
        currency: cost.currency,
        scale: normalized.scale,
      };
    }
    case "compound": {
      const totalPart = perUnitFromTotalCost(n.total, unitsNumber);
      if (totalPart === null) {
        return {
          number: new Amount(n.per_unit),
          currency: cost.currency,
          scale: writtenScale(n.per_unit),
        };
      }
      // `compute_cost_number` adds under the Decimal context too, so the
      // compound's total-derived part joins the per-unit part rounded.
      const sum = addDecimal(
        new Amount(n.per_unit),
        writtenScale(n.per_unit),
        totalPart,
        resolvedScale(n.total, totalPart),
      );
      return {
        number: sum.value,
        currency: cost.currency,
        scale: sum.scale,
      };
    }
    case "total": {
      const perUnit = perUnitFromTotalCost(n.value, unitsNumber);
      if (perUnit === null) return null;
      return {
        number: perUnit,
        currency: cost.currency,
        scale: resolvedScale(n.value, perUnit),
      };
    }
    default:
      return null;
  }
}

/** `currency \0 perUnit \0 costCurrency` — beancount's `(units.currency, Cost)` lot key. */
function lotKey(
  currency: string,
  costNumber: BigNumber | null,
  costCurrency: string | null,
): string {
  return `${currency}\0${costNumber ? costNumber.toString() : ""}\0${costCurrency ?? ""}`;
}

/**
 * Value one lot under `conversion`, returning `[currency, amount, scale]`. The
 * scale is Python's `Decimal` rule: a product's places are the sum of its
 * operands' (`10 × 180.00` is `1800.00`), where the `BigNumber` product alone
 * would say `1800` (w22/016).
 */
function valueLot(
  lot: Lot,
  conversion: Conversion,
  priceMap: PriceMap,
  date: string | undefined,
): ValuedAmount {
  switch (conversion.kind) {
    case "units":
      return [lot.currency, lot.number, lot.scale];
    case "units_by_cost":
      return [
        unitsByCostKey(lot.currency, lot.costCurrency),
        lot.number,
        lot.scale,
      ];
    case "at_cost": {
      // get_cost: units × per-unit cost, in the cost currency (else raw units).
      if (lot.costNumber && lot.costCurrency) {
        const valued = mulDecimal(
          lot.number,
          lot.scale,
          lot.costNumber,
          lot.costScale,
        );
        return [lot.costCurrency, valued.value, valued.scale];
      }
      return [lot.currency, lot.number, lot.scale];
    }
    case "at_value": {
      // get_market_value: price(units→cost.ccy) × units, else the COST value —
      // in the cost currency; a cost-less lot stays in its units currency.
      if (lot.costNumber && lot.costCurrency) {
        const rate = priceMap.getScaledRate(
          lot.currency,
          lot.costCurrency,
          date,
        );
        if (rate) {
          const valued = mulDecimal(
            lot.number,
            lot.scale,
            rate.value,
            rate.scale,
          );
          return [lot.costCurrency, valued.value, valued.scale];
        }
        const fallback = mulDecimal(
          lot.number,
          lot.scale,
          lot.costNumber,
          lot.costScale,
        );
        return [lot.costCurrency, fallback.value, fallback.scale];
      }
      return [lot.currency, lot.number, lot.scale];
    }
    case "currency": {
      // convert_position to the first target: direct price, else a cost-currency
      // two-hop (units → cost.ccy → target), else the raw units.
      const target = conversion.targets[0];
      const direct = priceMap.getScaledRate(lot.currency, target, date);
      if (direct) {
        const valued = mulDecimal(
          lot.number,
          lot.scale,
          direct.value,
          direct.scale,
        );
        return [target, valued.value, valued.scale];
      }
      if (lot.costCurrency && lot.costCurrency !== target) {
        const r1 = priceMap.getScaledRate(lot.currency, lot.costCurrency, date);
        if (r1) {
          const r2 = priceMap.getScaledRate(lot.costCurrency, target, date);
          if (r2) {
            // Chained left to right, rounding at each step as `Decimal` does.
            const first = mulDecimal(lot.number, lot.scale, r1.value, r1.scale);
            const chained = mulDecimal(
              first.value,
              first.scale,
              r2.value,
              r2.scale,
            );
            return [target, chained.value, chained.scale];
          }
        }
      }
      return [lot.currency, lot.number, lot.scale];
    }
  }
}

/**
 * The first day a `currency` lot is worth something in `target`, by the two
 * routes {@link valueLot} tries: its own quote, or for a lot held at a cost in
 * another currency that cost currency, from the day both legs have a quote.
 * `bea` dates the second route alike. `null` when neither ever opens.
 */
function firstValuedDay(
  currency: string,
  costCurrency: string | null,
  target: string,
  priceMap: PriceMap,
): string | null {
  const direct = priceMap.firstDate(currency, target);
  if (!costCurrency || costCurrency === target) return direct;
  const toCost = priceMap.firstDate(currency, costCurrency);
  const onward = priceMap.firstDate(costCurrency, target);
  if (toCost === null || onward === null) return direct;
  const routed = toCost > onward ? toCost : onward;
  return direct !== null && direct < routed ? direct : routed;
}

/**
 * A `(units.currency, cost)`-keyed inventory mirroring beancount's `Inventory`:
 * postings net into their matching lot, and {@link reduce} values every lot under
 * a {@link Conversion}.
 *
 * A lot that nets to zero is removed, as beancount's `add_amount` and Fava's
 * `CounterInventory.add` remove it, so the next amount starts a lot at its own
 * decimal places: `28.050`, `-28.050`, then `-21.75` hold `-21.75`, not the
 * `-21.750` a kept `0.000` lot passed on (w31-routine/357). A zero amount opens no lot.
 */
export class LotInventory {
  private readonly lots = new Map<string, Lot>();

  /**
   * Net `value` at `scale` into the lot at `key`, removing a lot that nets to
   * zero. `create` builds a new lot for a non-zero amount.
   */
  private net(
    key: string,
    value: BigNumber,
    scale: number,
    create: () => Lot,
  ): Lot | undefined {
    const existing = this.lots.get(key);
    if (existing === undefined) {
      if (value.isZero()) return undefined;
      const lot = create();
      this.lots.set(key, lot);
      return lot;
    }
    const net = addDecimal(existing.number, existing.scale, value, scale);
    if (net.value.isZero()) {
      this.lots.delete(key);
      return undefined;
    }
    existing.number = net.value;
    existing.scale = net.scale;
    return existing;
  }

  /** Net a posting's units into its `(currency, cost)` lot. */
  addPosting(posting: PostingJson): void {
    // A posting the engine could not fill has an empty number (w31-routine/218).
    if (!posting.units?.number) return;
    const perUnit = bookedCostPerUnit(posting);
    const costNumber = perUnit?.number ?? null;
    const costScale = perUnit?.scale ?? 0;
    const costCurrency = perUnit?.currency ?? null;
    const { currency } = posting.units;
    const key = lotKey(currency, costNumber, costCurrency);
    const incoming = new Amount(posting.units.number);
    const scale = writtenScale(posting.units.number);
    const lot = this.net(key, incoming, scale, () => ({
      number: incoming,
      scale,
      currency,
      costNumber,
      costScale,
      costCurrency,
    }));
    if (lot !== undefined) lot.costScale = Math.max(lot.costScale, costScale);
  }

  /** Net a cost-less amount already parsed, at its scale, into its lot. */
  addAmount(currency: string, value: BigNumber, scale: number): void {
    this.net(lotKey(currency, null, null), value, scale, () => ({
      number: value,
      scale,
      currency,
      costNumber: null,
      costScale: 0,
      costCurrency: null,
    }));
  }

  /**
   * For each commodity held, the first day prices value all its units in
   * `target`, or `null` when they never do for some of them
   * ({@link firstValuedDay}). One pass over the lots, so a book of many
   * unpriced commodities costs what valuing it does.
   */
  firstValuedDays(
    target: string,
    priceMap: PriceMap,
  ): Map<string, string | null> {
    const days = new Map<string, string | null>();
    this.lots.forEach(({ currency, costCurrency }) => {
      const day = firstValuedDay(currency, costCurrency, target, priceMap);
      const known = days.get(currency);
      if (known === undefined || day === null) days.set(currency, day);
      else if (known !== null && day > known) days.set(currency, day);
    });
    return days;
  }

  /**
   * Beancount's `Inventory.get_currency_units`: the units of every lot in
   * `currency` added onto a `Decimal` zero, so `0` when there are none, at
   * the widest places of the lots summed.
   */
  currencyUnits(currency: string): { value: BigNumber; scale: number } {
    let total = { value: new Amount(0), scale: 0 };
    this.lots.forEach((lot) => {
      if (lot.currency !== currency) return;
      total = addDecimal(total.value, total.scale, lot.number, lot.scale);
    });
    return total;
  }

  /** A deep copy (for the running-inventory snapshots the line charts take). */
  clone(): LotInventory {
    const copy = new LotInventory();
    this.lots.forEach((lot, key) => copy.lots.set(key, { ...lot }));
    return copy;
  }

  /** Net another inventory's lots into this one (account-tree ancestor roll-up). */
  merge(other: LotInventory): void {
    other.lots.forEach((lot, key) => {
      const merged = this.net(key, lot.number, lot.scale, () => ({ ...lot }));
      if (merged !== undefined) {
        merged.costScale = Math.max(merged.costScale, lot.costScale);
      }
    });
  }

  /** Reduce every lot to a `currency -> amount` map under `conversion`. */
  reduce(
    conversion: Conversion,
    priceMap: PriceMap,
    date: string | undefined,
  ): Map<string, BigNumber> {
    const out = new Map<string, BigNumber>();
    this.reduceScaled(conversion, priceMap, date).forEach(
      ({ value }, currency) => out.set(currency, value),
    );
    return out;
  }

  /**
   * {@link reduce}, keeping each amount's decimal places: the units' written
   * scale where they pass through unconverted (`1250.50 EUR` stays two
   * places), the units' plus the cost's or price's written places where they
   * are valued (`10 × 180.00` is `1800.00`, as Python's `Decimal` multiplies),
   * the widest across a sum.
   * Serialised with `toString()`, `0.00000050` went out as `5e-7` and
   * `1250.50` as `1250.5`, and clients read the display scale from that
   * string (w21/125).
   */
  reduceScaled(
    conversion: Conversion,
    priceMap: PriceMap,
    date: string | undefined,
  ): Map<string, { value: BigNumber; scale: number }> {
    let out = new Map<string, { value: BigNumber; scale: number }>();
    // First pass — value each lot (cost-aware) into targets[0] (or the sole
    // target for non-currency conversions).
    this.lots.forEach((lot) => {
      const [currency, value, scale] = valueLot(
        lot,
        conversion,
        priceMap,
        date,
      );
      addScaledInto(out, currency, value, scale);
    });

    // Multi-currency conversion (`convert_position` chained, fava
    // `_CurrencyConversion.apply`): a currency that failed targets[0] gets a
    // shot at targets[1], then targets[2], … The result after the first pass is
    // COST-LESS, so each subsequent hop is a plain price lookup (or passthrough
    // when still unconvertible). Without this, a GBP position with only a
    // GBP→EUR price under `"USD,EUR"` wrongly stays GBP instead of becoming EUR.
    if (conversion.kind === "currency") {
      for (let i = 1; i < conversion.targets.length; i += 1) {
        const target = conversion.targets[i];
        const next = new Map<string, { value: BigNumber; scale: number }>();
        out.forEach(({ value, scale }, currency) => {
          const rate = priceMap.getScaledRate(currency, target, date);
          if (rate) {
            const hopped = mulDecimal(value, scale, rate.value, rate.scale);
            addScaledInto(next, target, hopped.value, hopped.scale);
          } else addScaledInto(next, currency, value, scale);
        });
        out = next;
      }
    }
    return out;
  }
}

/**
 * Net `value` into `map[currency]`, keeping the widest scale. A total that
 * nets to zero leaves, as in Fava's `SimpleCounterInventory.add`, so it passes
 * no places to the next lot (w31-routine/357).
 */
function addScaledInto(
  map: Map<string, { value: BigNumber; scale: number }>,
  currency: string,
  value: BigNumber,
  scale: number,
): void {
  const existing = map.get(currency);
  const total = existing
    ? addDecimal(existing.value, existing.scale, value, scale)
    : { value, scale };
  if (total.value.isZero()) map.delete(currency);
  else map.set(currency, total);
}

/**
 * Whether `account` is a flow: an income or expenses account, by its root
 * component, whose postings are valued on the day they happened.
 */
export function isFlowAccount(
  account: string,
  flowRoots: readonly string[],
): boolean {
  return account !== "" && flowRoots.includes(account.split(":", 1)[0]);
}

/**
 * Postings kept for one read under `target`. For income and expenses
 * (`byDay`), one inventory per day, so each is valued at the price on the day
 * it happened (w1/m49).
 *
 * A flow is worth what it was when it happened: a trip paid in EUR in January
 * cost what EUR was worth in January. Valued as one inventory at the report's
 * date, a later quote revalued it, so an income statement's trees no longer
 * matched the interval rows beneath them, and the same days totalled
 * differently by month and by year. `bea` applies the same rule.
 */
export class FlowLots {
  private readonly days = new Map<string, LotInventory>();
  private readonly byDay: boolean;

  constructor(
    private readonly target: string,
    private readonly priceMap: PriceMap,
    flows: boolean,
  ) {
    const { kind } = parseConversion(target);
    // `units`, `units_by_cost` and `at_cost` read no price: any day reads alike.
    this.byDay = flows && (kind === "currency" || kind === "at_value");
  }

  /** Net a posting booked on `date` into that day's inventory. */
  addPosting(date: string, posting: PostingJson): void {
    const key = this.byDay ? date : "";
    let day = this.days.get(key);
    if (!day) {
      day = new LotInventory();
      this.days.set(key, day);
    }
    day.addPosting(posting);
  }

  /**
   * The postings as one inventory, and the target that reads it. By day, each
   * day is valued at its own price, as `convert(position, 'USD', date)` does,
   * and the inventory holds what the conversion returned, read as `units`;
   * what a day cannot be valued in stays in its own commodity, so no later
   * quote revalues it, and `unvalued` names that commodity and day
   * (w31-routine/480). Otherwise the lots are kept for `target` itself, and
   * whoever values them knows the day.
   */
  settle(): {
    inventory: LotInventory;
    readAs: string;
    unvalued: UnvaluedDay[];
  } {
    if (!this.byDay) {
      return {
        inventory: this.days.get("") ?? new LotInventory(),
        readAs: this.target,
        unvalued: [],
      };
    }
    const conversion = parseConversion(this.target);
    const inventory = new LotInventory();
    const unvalued: UnvaluedDay[] = [];
    this.days.forEach((day, date) => {
      const valued = day.reduceScaled(conversion, this.priceMap, date);
      valued.forEach(({ value, scale }, currency) =>
        inventory.addAmount(currency, value, scale),
      );
      unvalued.push(
        ...unvaluedOn(day, valued.keys(), conversion, this.priceMap, date),
      );
    });
    return { inventory, readAs: "units", unvalued };
  }
}

/** A day an amount stayed in `currency` because no price valued it. */
export interface UnvaluedDay {
  currency: string;
  date: string;
  /** The first day prices value it, after `date`; `null` when none do. */
  first: string | null;
}

/**
 * What a currency conversion left unconverted of `inventory` on `date`: each
 * of the `valued` currencies that is none of its targets. A strategy
 * (`units`, `at_cost`, `at_value`) asks for no price, so it leaves nothing
 * unconverted.
 */
export function unvaluedOn(
  inventory: LotInventory,
  valued: Iterable<string>,
  conversion: Conversion,
  priceMap: PriceMap,
  date: string,
): UnvaluedDay[] {
  if (conversion.kind !== "currency") return [];
  const left = [...valued].filter(
    (currency) => !conversion.targets.includes(currency),
  );
  if (left.length === 0) return [];
  const first = inventory.firstValuedDays(conversion.targets[0], priceMap);
  return left.map((currency) => ({
    currency,
    date,
    first: first.get(currency) ?? null,
  }));
}
