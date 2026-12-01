import BigNumber from "bignumber.js";
import { transactionPostings } from "./block-index";
import {
  divided,
  fitted,
  postingDecimals,
  type Decimal,
  type PostingDecimals,
} from "./posting-syntax-errors";
import { splitIntoBlocks } from "./source-slice";
import {
  inferPostingTolerances,
  resolvedTolerance,
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
  scanToleranceMultiplier,
  scanUsePreciseInterpolation,
  type ToleranceDefaults,
  type ToleranceMode,
  type ToleranceRow,
} from "./tolerance-options";

/**
 * The number stock books for an elided posting, written into its line before
 * the engine books it (w31/199).
 *
 * Stock fills an elided posting with the transaction's residual and rounds it
 * to twice the currency's tolerance (`quantize_with_tolerance`,
 * `core/interpolate.py`), the tolerance `infer_tolerances` gives: the
 * currency's own `inferred_tolerance_default`, widened by the decimals of the
 * transaction's postings in that currency and, under
 * `infer_tolerance_from_cost`, by their costs and prices. The `*` default is
 * only the fallback for a currency with none of these. Under
 * `use_precise_interpolation` the smallest of them rounds, not the largest. A
 * tolerance of zero, or one whose doubled digits number five or more, leaves
 * the residual as it is.
 *
 * rustledger 0.24.0 rounds with the largest of the transaction's decimals, the
 * currency's own default and the `*` default, and only where the transaction
 * writes the currency with decimals. It ignores `use_precise_interpolation`
 * and the cost and price shares. So under `*:0.005` three nights at
 * `80.00 EUR @ 1.0937 USD` booked `-87.496 USD` each where stock books
 * `-87.50 USD`, and a month-end balance copied from the statement failed;
 * `Equity:E` against `20.057 USD` booked `-20.06 USD` where stock keeps
 * `-20.057 USD`.
 *
 * A ledger whose entry point sets none of a `*` default above zero,
 * `infer_tolerance_from_cost` and `use_precise_interpolation` is left alone:
 * there the engine rounds as stock does. Otherwise each transaction with one
 * elided posting and a residual in one currency gets stock's number written
 * after the account (`Assets:Bank` → `Assets:Bank  -87.50 USD`), so the
 * balances, BQL and the journal read it. No line moves. Left as the engine
 * books it: a transaction whose residual needs a lot the engine picks (a sale
 * written `{}`), a compound cost, a cost or price with a number left out, a
 * residual in two currencies or none, two elided postings, and an unrounded
 * residual that Python's 28-digit division leaves off the engine's face-value
 * sum (a `@@` total that does not divide), which the engine would then find
 * unbalanced.
 *
 * Remove the rewrite when the engine rounds as stock does; the live check in
 * `scripts/interpolation-rounding.ts` shows when.
 */

/** What stock reads from the entry point to round an elided posting. */
export interface InterpolationOptions {
  defaults: ToleranceDefaults;
  multiplier: BigNumber;
  fromCost: boolean;
  mode: ToleranceMode;
  /** The options in one string, keying {@link scans}. */
  key: string;
}

/** Python's `MAX_TOLERANCE_DIGITS`: a quantum this long was not written by hand. */
const MAX_TOLERANCE_DIGITS = 5;
/** Python `Decimal`'s default precision, in significant digits. */
const PRECISION = 28;

/** The last entry point read, and its options: every query reads them again. */
let lastRead: {
  entryPoint: string;
  options: InterpolationOptions | undefined;
} = { entryPoint: "", options: undefined };

/**
 * The entry point's options for {@link withStockInterpolation}, or
 * `undefined` when the engine already rounds an elided posting as stock does.
 */
export function interpolationOptions(
  entryPoint: string | undefined,
): InterpolationOptions | undefined {
  if (
    entryPoint === undefined ||
    !/inferred_tolerance_default|infer_tolerance_from_cost|use_precise_interpolation/u.test(
      entryPoint,
    )
  ) {
    return undefined;
  }
  if (lastRead.entryPoint !== entryPoint) {
    lastRead = { entryPoint, options: readOptions(entryPoint) };
  }
  return lastRead.options;
}

function readOptions(entryPoint: string): InterpolationOptions | undefined {
  const contents = [entryPoint];
  const defaults = scanInferredToleranceDefaults(contents);
  const fromCost = scanInferToleranceFromCost(contents);
  const mode = scanUsePreciseInterpolation(contents) ? "min" : "max";
  const star = defaults.get("*");
  if (!fromCost && mode === "max" && (star === undefined || star.isZero())) {
    return undefined;
  }
  const multiplier = scanToleranceMultiplier(contents);
  return {
    defaults,
    multiplier,
    fromCost,
    mode,
    key: [
      ...[...defaults].map(([currency, value]) => `${currency}:${value}`),
      multiplier.toFixed(),
      fromCost,
      mode,
    ].join(" "),
  };
}

/** `perUnit × units` as stock weighs it, and the exact product. */
function weight(
  perUnit: Decimal,
  units: Decimal,
): { number: Decimal; exact: BigNumber } {
  const exact = perUnit.value.times(units.value);
  return { number: fitted(exact, perUnit.exponent + units.exponent), exact };
}

const sum = (a: Decimal, b: Decimal): Decimal =>
  fitted(a.value.plus(b.value), Math.min(a.exponent, b.exponent));

const ZERO: Decimal = { value: new BigNumber(0), exponent: 0 };

/** A `Decimal` as fixed-point text, all its digits kept (`10.50`, `-90`). */
const fixedText = ({ value, exponent }: Decimal): string =>
  value.toFixed(Math.max(0, -exponent));

const absolute = (number: Decimal): Decimal => ({
  value: number.value.abs(),
  exponent: number.exponent,
});

/** A posting's weight as stock's `get_weight` gives it, with its tolerance row. */
interface Weighed {
  number: Decimal;
  /**
   * The weight the engine gives it: exact, a `@@` total or a `{{…}}` total
   * at face value where stock divides it into a 28-digit per-unit figure.
   */
  face: BigNumber;
  currency: string;
  row: ToleranceRow;
}

/**
 * The weight of a posting whose text fixes it, or `undefined` when booking
 * decides it or stock refuses the posting.
 */
function weigh(posting: PostingDecimals): Weighed | undefined {
  const units = posting.units.number;
  const currency = posting.units.currency;
  if (units === undefined || currency === undefined) return undefined;
  const row: ToleranceRow = {
    units: { number: fixedText(units), currency },
  };
  // The parser divides a `@@` total by |units|; a negative price is refused.
  let price:
    | { perUnit: Decimal; total: BigNumber | undefined; currency: string }
    | undefined;
  if (posting.price !== undefined) {
    const { number, currency: priced, total } = posting.price;
    if (number === undefined || priced === undefined) return undefined;
    if (number.value.isNegative()) return undefined;
    const perUnit = !total
      ? number
      : units.value.isZero()
        ? ZERO
        : divided(number, absolute(units));
    if (perUnit === null) return undefined;
    price = {
      perUnit,
      total: total ? number.value : undefined,
      currency: priced,
    };
    row.prices = [{ number: fixedText(perUnit), currency: priced }];
  }
  const cost = posting.cost;
  if (cost === undefined) {
    if (price === undefined) {
      return { number: units, face: units.value, currency, row };
    }
    const { number, exact } = weight(price.perUnit, units);
    return {
      number,
      // The engine weighs a `@@` total at face value, signed as the units.
      face:
        price.total === undefined
          ? exact
          : units.value.isZero()
            ? new BigNumber(0)
            : price.total.times(units.value.isNegative() ? -1 : 1),
      currency: price.currency,
      row,
    };
  }
  // A lot booking picks needs the engine; so do a compound cost, a number or
  // currency left out, a cost stock refuses, and a sale from a total cost.
  const amount = cost.amount;
  if (
    cost.refused ||
    amount === undefined ||
    amount.hashed ||
    amount.per === undefined ||
    amount.currency === undefined ||
    (price !== undefined && price.currency !== amount.currency) ||
    units.value.isZero() ||
    (cost.total && units.value.isNegative())
  ) {
    return undefined;
  }
  row.cost = {
    numbers: cost.total
      ? [fixedText(amount.per), "0"]
      : [fixedText(amount.per)],
    currency: amount.currency,
  };
  // `{{T C}}` is `CostSpec(number_per=0, number_total=T)`, and booking takes
  // `(T + 0 × |units|) / |units|` per unit.
  const perUnit = cost.total
    ? divided(
        sum(amount.per, weight(ZERO, absolute(units)).number),
        absolute(units),
      )
    : amount.per;
  if (perUnit === null) return undefined;
  const { number, exact } = weight(perUnit, units);
  return {
    number,
    face: cost.total ? amount.per.value : exact,
    currency: amount.currency,
    row,
  };
}

/** Whether a posting line is the account alone, stock's elided posting. */
const elided = (posting: PostingDecimals): boolean =>
  posting.units.number === undefined &&
  posting.units.currency === undefined &&
  posting.cost === undefined &&
  posting.price === undefined;

/**
 * `number` rounded as `quantize_with_tolerance` rounds it: to the exponent of
 * twice `tolerance`, half-even, when that has fewer than five digits;
 * `undefined` when stock leaves it as it is, `null` when the result would not
 * fit in 28 digits.
 */
function quantized(
  number: Decimal,
  tolerance: BigNumber,
): Decimal | null | undefined {
  if (tolerance.isZero()) return undefined;
  const quantum = tolerance.times(2);
  const digits = quantum.sd();
  if (digits >= MAX_TOLERANCE_DIGITS) return undefined;
  const exponent = (quantum.e ?? 0) - digits + 1;
  const value = number.value
    .shiftedBy(-exponent)
    .integerValue(BigNumber.ROUND_HALF_EVEN)
    .shiftedBy(exponent);
  if (!value.isZero() && (value.e ?? 0) - exponent + 1 > PRECISION) return null;
  return { value, exponent };
}

/**
 * The amount stock books for the one elided posting of a transaction, and
 * where on its line it goes, or `undefined` when the text alone does not
 * give it.
 */
function stockInterpolation(
  postings: ReadonlyArray<{ line: number; read: PostingDecimals }>,
  options: InterpolationOptions,
): { line: number; at: number; amount: string } | undefined {
  const auto = postings.filter(({ read }) => elided(read));
  if (auto.length !== 1) return undefined;
  const target = auto[0]!;
  // `compute_residual`: each weight added to an inventory in order, a
  // position that nets to zero dropped.
  const residual = new Map<string, Decimal>();
  const face = new Map<string, BigNumber>();
  const rows: ToleranceRow[] = [];
  for (const { read } of postings) {
    if (read === target.read) continue;
    const weighed = weigh(read);
    if (weighed === undefined) return undefined;
    rows.push(weighed.row);
    const { currency } = weighed;
    face.set(
      currency,
      (face.get(currency) ?? new BigNumber(0)).plus(weighed.face),
    );
    const held = residual.get(currency);
    if (held === undefined) {
      if (!weighed.number.value.isZero()) {
        residual.set(currency, weighed.number);
      }
      continue;
    }
    const added = sum(held, weighed.number);
    if (added.value.isZero()) residual.delete(currency);
    else residual.set(currency, added);
  }
  if (residual.size !== 1) return undefined;
  const [[currency, left]] = [...residual] as [[string, Decimal]];
  const owed: Decimal = {
    value: left.value.negated(),
    exponent: left.exponent,
  };
  const tolerance = resolvedTolerance(
    currency,
    inferPostingTolerances(
      rows,
      options.multiplier,
      options.fromCost,
      options.mode,
    ).get(currency),
    options.defaults,
    options.mode,
  );
  const rounded = quantized(owed, tolerance);
  // Unrounded, stock's figure must be the one the engine weighs the other
  // postings to, or the engine would find the transaction off by the dust
  // of Python's 28-digit division.
  if (
    rounded === null ||
    (rounded === undefined &&
      !owed.value.negated().isEqualTo(face.get(currency)!))
  ) {
    return undefined;
  }
  return {
    line: target.line,
    at: target.read.accountEnd,
    amount: `${fixedText(rounded ?? owed)} ${currency}`,
  };
}

/**
 * The last texts written. `parseableFiles` hands a ledger's files over several
 * times for one parse and for every query.
 */
const scans = new Map<string, { key: string; rewritten: string }>();
const SCANS_KEPT = 8;

/**
 * `source` with stock's number written into each elided posting whose
 * transaction's text gives it, under the entry point's `options`
 * ({@link interpolationOptions}); `source` itself when `options` is
 * `undefined`.
 */
export function withStockInterpolation(
  source: string,
  options: InterpolationOptions | undefined,
): string {
  if (options === undefined) return source;
  const cached = scans.get(source);
  if (cached !== undefined && cached.key === options.key) {
    return cached.rewritten;
  }
  let lines: string[] | undefined;
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated) continue;
    const postings = transactionPostings(block, postingDecimals);
    if (postings === null) continue;
    const written = stockInterpolation(postings, options);
    if (written === undefined) continue;
    lines ??= source.split("\n");
    const text = lines[written.line - 1]!;
    lines[written.line - 1] =
      `${text.slice(0, written.at)}  ${written.amount}${text.slice(written.at)}`;
  }
  const rewritten = lines === undefined ? source : lines.join("\n");
  if (scans.size >= SCANS_KEPT) scans.delete(scans.keys().next().value!);
  scans.set(source, { key: options.key, rewritten });
  return rewritten;
}
