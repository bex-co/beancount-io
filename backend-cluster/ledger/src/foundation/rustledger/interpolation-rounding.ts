import BigNumber from "bignumber.js";
import { transactionPostings } from "./block-index";
import {
  COST_INNER,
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
import { withStockLines } from "./stock-lines";

/**
 * The number stock books for an elided posting, written into its line before
 * the engine books it (w31-routine/199).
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
 * Where the entry point sets a `*` default above zero,
 * `infer_tolerance_from_cost` or `use_precise_interpolation`, each
 * transaction with one elided posting and a residual in one currency gets
 * stock's number written after the account (`Assets:Bank` →
 * `Assets:Bank  -87.50 USD`), so the balances, BQL and the journal read it.
 * No line moves. Without them the engine rounds with stock's tolerance, but
 * it weighs a `@@` total at face value where stock divides it to 28 digits,
 * and at a tie that dust decides the cent: `222.49 EUR @@ 44.235 USD` and
 * `0.45 USD` leave stock `44.68500…01 USD`, rounded to `-44.69 USD`, where
 * the engine rounds `44.685` half-even to `-44.68` (w31-routine/660). So
 * there only a transaction with a `@@` total whose residual stock rounds
 * gets stock's number. Left as the engine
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
let lastRead: { entryPoint: string; options: InterpolationOptions } | undefined;

/**
 * Every option stock reads from the entry point to round an interpolated
 * number, `entryPoint` being that file's text.
 */
export function toleranceOptions(
  entryPoint: string | undefined,
): InterpolationOptions {
  const text =
    entryPoint !== undefined && entryPoint.includes("option") ? entryPoint : "";
  if (lastRead?.entryPoint !== text) {
    lastRead = { entryPoint: text, options: readOptions(text) };
  }
  return lastRead.options;
}

/**
 * Whether the engine rounds an elided posting with stock's tolerance under
 * `options`: no `*` default above zero, `infer_tolerance_from_cost` or
 * `use_precise_interpolation`.
 */
function roundsWithStockTolerance(options: InterpolationOptions): boolean {
  const star = options.defaults.get("*");
  return (
    !options.fromCost &&
    options.mode === "max" &&
    (star === undefined || star.isZero())
  );
}

/**
 * The entry point's options, or `undefined` when the engine rounds an elided
 * posting with stock's tolerance ({@link roundsWithStockTolerance}).
 */
export function interpolationOptions(
  entryPoint: string | undefined,
): InterpolationOptions | undefined {
  const options = toleranceOptions(entryPoint);
  return roundsWithStockTolerance(options) ? undefined : options;
}

function readOptions(entryPoint: string): InterpolationOptions {
  const contents = [entryPoint];
  const defaults = scanInferredToleranceDefaults(contents);
  const fromCost = scanInferToleranceFromCost(contents);
  const mode = scanUsePreciseInterpolation(contents) ? "min" : "max";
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

const negated = (number: Decimal): Decimal => ({
  value: number.value.negated(),
  exponent: number.exponent,
});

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
  const row = writtenToleranceRow(posting);
  if (units === undefined || currency === undefined || row === undefined) {
    return undefined;
  }
  let price:
    | { perUnit: Decimal; total: BigNumber | undefined; currency: string }
    | undefined;
  if (posting.price !== undefined) {
    const { number, currency: priced, total } = posting.price;
    const perUnit = parsedPrice(posting);
    if (number === undefined || priced === undefined || !perUnit) {
      return undefined;
    }
    price = {
      perUnit,
      total: total ? number.value : undefined,
      currency: priced,
    };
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

/**
 * A price as stock's parser leaves it: per unit, a `@@` total divided by
 * |units|. `undefined` when the line has none or stock refuses it (a
 * negative number), `null` when it leaves its number out.
 */
function parsedPrice(posting: PostingDecimals): Decimal | null | undefined {
  const { price, units } = posting;
  if (price === undefined || price.currency === undefined) return undefined;
  if (price.number === undefined) return null;
  if (price.number.value.isNegative()) return undefined;
  if (!price.total) return price.number;
  if (units.number === undefined) return undefined;
  return units.number.value.isZero()
    ? ZERO
    : (divided(price.number, absolute(units.number)) ?? undefined);
}

/**
 * A posting line as `infer_tolerances` reads the parsed posting, before
 * booking: its units as written, its cost spec's numbers when the spec names
 * a currency (`{}` names none, so it widens no currency), and its per-unit
 * price. A line that leaves its units number out reads nothing, as stock
 * skips it. `undefined` when stock refuses the line.
 */
function writtenToleranceRow(
  posting: PostingDecimals,
): ToleranceRow | undefined {
  const { units, cost } = posting;
  if (cost?.refused) return undefined;
  if (units.number === undefined || units.currency === undefined) return {};
  const row: ToleranceRow = {
    units: { number: fixedText(units.number), currency: units.currency },
  };
  const price = parsedPrice(posting);
  if (price === undefined && posting.price !== undefined) return undefined;
  if (price) {
    row.prices = [
      { number: fixedText(price), currency: posting.price!.currency! },
    ];
  }
  const amount = cost?.amount;
  if (amount?.currency !== undefined) {
    // `{{T C}}` is `CostSpec(number_per=0, number_total=T)`.
    row.cost = {
      numbers: cost!.total
        ? amount.per === undefined
          ? []
          : [fixedText(amount.per), "0"]
        : [amount.per, amount.total].flatMap((number) =>
            number === undefined ? [] : [fixedText(number)],
          ),
      currency: amount.currency,
    };
  }
  return row;
}

/** A transaction's lines as `infer_tolerances` reads them, before booking. */
export interface WrittenTolerances {
  /** Each line's {@link writtenToleranceRow}. */
  rows: readonly ToleranceRow[];
  /**
   * Stock's `seen_currencies`: each line's units, cost and price currency,
   * its number written or not. A cost spec of `{}`, a date or a label alone
   * names none.
   */
  named: ReadonlySet<string>;
}

/** The currencies `postings` name, as {@link WrittenTolerances} reads them. */
function namedCurrencies(postings: readonly PostingDecimals[]): Set<string> {
  const named = new Set<string>();
  for (const { units, cost, price } of postings) {
    for (const currency of [
      units.currency,
      cost?.amount?.currency,
      price?.currency,
    ]) {
      if (currency !== undefined) named.add(currency);
    }
  }
  return named;
}

/**
 * `postings`' {@link WrittenTolerances}, or `undefined` when stock refuses
 * one of them.
 */
export function writtenTolerances(
  postings: readonly PostingDecimals[],
): WrittenTolerances | undefined {
  const rows: ToleranceRow[] = [];
  for (const posting of postings) {
    const row = writtenToleranceRow(posting);
    if (row === undefined) return undefined;
    rows.push(row);
  }
  return { rows, named: namedCurrencies(postings) };
}

/**
 * The tolerance stock rounds an interpolated number in `currency` to, from
 * the lines as written: the transaction's own, under `options`, then the
 * currency's default, then `*`.
 *
 * Stock keeps a currency's own default only for a currency a line names
 * (`seen_currencies`). Beside a sale written `{}`, a date or a label, whose
 * lot booking gives the cost currency, with the other leg elided, no line
 * names it: under `USD:0.01` stock fills a donation of `-14 QAPY {}` from a
 * `{19.2072 USD}` lot `268.9008 USD`, rounded by `*` alone, where the engine
 * rounds by USD's own default to `268.90` (w31-routine/236). A currency no line
 * names implies no tolerance either, so `*` alone rounds it.
 */
export function interpolationTolerance(
  currency: string,
  { rows, named }: WrittenTolerances,
  options: InterpolationOptions,
): BigNumber {
  if (!named.has(currency)) {
    return options.defaults.get("*") ?? new BigNumber(0);
  }
  return resolvedTolerance(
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
}

/** Whether a posting line is the account alone, stock's elided posting. */
export const elided = (posting: PostingDecimals): boolean =>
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
export function quantized(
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
 * give it. With `totalsOnly`, only for a transaction with a `@@` total whose
 * residual stock rounds.
 */
function stockInterpolation(
  postings: ReadonlyArray<{ line: number; read: PostingDecimals }>,
  options: InterpolationOptions,
  totalsOnly: boolean,
): { line: number; at: number; amount: string } | undefined {
  if (totalsOnly && !postings.some(({ read }) => read.price?.total)) {
    return undefined;
  }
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
  const rounded = quantized(
    owed,
    interpolationTolerance(
      currency,
      { rows, named: namedCurrencies(postings.map(({ read }) => read)) },
      options,
    ),
  );
  // Unrounded, stock's figure must be the one the engine weighs the other
  // postings to, or the engine would find the transaction off by the dust
  // of Python's 28-digit division.
  if (
    rounded === null ||
    (rounded === undefined &&
      (totalsOnly || !owed.value.negated().isEqualTo(face.get(currency)!)))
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
 * ({@link toleranceOptions}). Where the engine rounds with stock's tolerance
 * ({@link roundsWithStockTolerance}), only beside a `@@` total, and a file
 * with none is `source` itself.
 */
export function withStockInterpolation(
  source: string,
  options: InterpolationOptions,
): string {
  const totalsOnly = roundsWithStockTolerance(options);
  if (totalsOnly && !source.includes("@@")) return source;
  const cached = scans.get(source);
  if (cached !== undefined && cached.key === options.key) {
    return cached.rewritten;
  }
  let lines: string[] | undefined;
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated || (totalsOnly && !block.text.includes("@@"))) {
      continue;
    }
    const postings = transactionPostings(block, postingDecimals);
    if (postings === null) continue;
    const written = stockInterpolation(postings, options, totalsOnly);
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

/**
 * Whether a posting line leaves its units number out at a full compound cost
 * (`Assets:Broker  QAR {10 # 5 USD}`), the one number stock fills from the
 * balance as `(weight − total) / per-unit`.
 */
const unitsLeftOutAtCompound = ({ units, cost }: PostingDecimals): boolean =>
  units.number === undefined &&
  units.currency !== undefined &&
  cost !== undefined &&
  !cost.total &&
  !cost.refused &&
  cost.amount?.hashed === true &&
  cost.amount.per !== undefined &&
  cost.amount.total !== undefined &&
  cost.amount.currency !== undefined;

/**
 * A posting line that may be one: an account, a currency, then a `{` that
 * holds a `#`. Read only to skip a file that holds none.
 */
const MAY_LEAVE_UNITS_OUT_AT_COMPOUND_RE = withStockLines(
  new RegExp(
    String.raw`^[ \t]+(?:\S[ \t]+)?\S+[ \t]+(?:[A-Z]|\/[0-9'._-]*[A-Z])[A-Z0-9'._-]*[ \t]*\{${COST_INNER}#`,
    "mu",
  ),
);

/**
 * The units stock books for the one posting of a transaction that leaves them
 * out at a compound cost, and where on its line they go, or `undefined` when
 * the text alone does not give them or stock books no positive number.
 */
function stockCompoundUnits(
  postings: ReadonlyArray<{ line: number; read: PostingDecimals }>,
  options: () => InterpolationOptions,
): { line: number; at: number; amount: string } | undefined {
  const targets = postings.filter(({ read }) => unitsLeftOutAtCompound(read));
  if (targets.length !== 1) return undefined;
  const target = targets[0]!;
  const amount = target.read.cost!.amount!;
  const [per, total, currency] = [amount.per!, amount.total!, amount.currency!];
  // Stock refuses a zero per-unit cost: "Cannot infer per-unit cost only
  // from total".
  if (per.value.isZero()) return undefined;
  // `compute_residual` over the other postings, which must all weigh.
  const residual = new Map<string, Decimal>();
  const rows: ToleranceRow[] = [];
  for (const { read } of postings) {
    if (read === target.read) continue;
    const weighed = weigh(read);
    if (weighed === undefined) return undefined;
    rows.push(weighed.row);
    const held = residual.get(weighed.currency);
    const added =
      held === undefined ? weighed.number : sum(held, weighed.number);
    if (added.value.isZero()) residual.delete(weighed.currency);
    else residual.set(weighed.currency, added);
  }
  // Stock fills each currency group on its own: the cost's is the one.
  const left = residual.get(currency);
  if (left === undefined) return undefined;
  // `(weight − number_total) / number_per`, the weight the residual's negation.
  const units = divided(sum(negated(left), negated(total)), per);
  // Only a positive number balances: booked, `|units|` divides the total, so
  // stock leaves a negative one unbalanced.
  if (units === null || !units.value.isPositive()) return undefined;
  const rounded = quantized(
    units,
    interpolationTolerance(
      target.read.units.currency!,
      { rows, named: namedCurrencies(postings.map(({ read }) => read)) },
      options(),
    ),
  );
  if (rounded === null || rounded?.value.isZero()) return undefined;
  return {
    line: target.line,
    at: target.read.accountEnd,
    amount: fixedText(rounded ?? units),
  };
}

/** The last texts {@link withStockCompoundUnits} wrote, as {@link scans}. */
const compoundScans = new Map<string, { key: string; rewritten: string }>();

/**
 * `source` with the units stock books written into each posting that leaves
 * them out at a full compound cost (w31-routine/218).
 *
 * A broker fill with its commission folded into the cost basis is written
 * `Assets:Broker  QAR {10 # 5 USD}` against `-55.00 USD`. Stock fills the
 * units as `(weight − total) / per-unit` (`booking_full.interpolate_group`),
 * rounds them as it rounds any interpolated number (twice the units
 * currency's tolerance, under the entry point's options), and books the lot
 * at `per-unit + total / units`: `5.00 QAR {11 USD}`. rustledger 0.24.0
 * refuses it ("a compound cost `{a # b}` can balance at two different units
 * numbers, one positive and one negative") and leaves the posting's number
 * empty. Booked, only the positive number balances, as `|units|` divides the
 * total; stock leaves a negative one unbalanced, so it is left to the engine.
 *
 * The number is written after the account, so the balances, BQL and the
 * journal read it; no line moves. Left as written: a zero per-unit cost
 * (stock's "Cannot infer per-unit cost only from total"), a total cost, a
 * compound with a number left out, two such postings, any other posting whose
 * weight the text does not fix (an elided leg, a sale written `{}`), no
 * residual in the cost's currency, and a number that rounds to zero. Where no
 * posting writes an amount in the cost's currency (a cash leg converted with
 * `@`), the engine tolerates no residual there, so rounded or 28-digit units
 * can leave it a dust imbalance stock's default tolerance accepts. Stock books the lot without a date where the engine dates
 * it the transaction's day. Remove the rewrite when the engine interpolates
 * the units as stock does; the live check in
 * `scripts/compound-cost-interpolation.ts` shows when.
 */
export function withStockCompoundUnits(
  source: string,
  entryPoint: string | undefined,
): string {
  if (
    !source.includes("#") ||
    !MAY_LEAVE_UNITS_OUT_AT_COMPOUND_RE.test(source)
  ) {
    return source;
  }
  const options = () => toleranceOptions(entryPoint);
  const cached = compoundScans.get(source);
  if (cached !== undefined && cached.key === options().key) {
    return cached.rewritten;
  }
  let lines: string[] | undefined;
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated) continue;
    const postings = transactionPostings(block, postingDecimals);
    if (postings === null) continue;
    const written = stockCompoundUnits(postings, options);
    if (written === undefined) continue;
    lines ??= source.split("\n");
    const text = lines[written.line - 1]!;
    lines[written.line - 1] =
      `${text.slice(0, written.at)}  ${written.amount}${text.slice(written.at)}`;
  }
  const rewritten = lines === undefined ? source : lines.join("\n");
  if (compoundScans.size >= SCANS_KEPT) {
    compoundScans.delete(compoundScans.keys().next().value!);
  }
  compoundScans.set(source, { key: options().key, rewritten });
  return rewritten;
}
