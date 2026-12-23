import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { bodyLines, indexBlocks, NOT_POSTING } from "./block-index";
import { unbookedTransactions } from "./book-errors";
import {
  type BookedUnits,
  lotKey,
  stockBookedUnits,
  type Units,
} from "./booked-units";
import {
  bookedNumber,
  divideWithPythonDecimalContext,
  roundWithPythonDecimalContext,
} from "./decimal-context";
import {
  type InterpolationOptions,
  interpolationTolerance,
  quantized,
  toleranceOptions,
  type WrittenTolerances,
  writtenTolerances,
} from "./interpolation-rounding";
import {
  type Decimal,
  postingAmounts,
  postingDecimals,
  type PostingAmounts,
  type PostingDecimals,
} from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import { includeTraversalOrder, type SourceBlock } from "./source-slice";
import {
  impliedDecimals,
  inferPostingTolerances,
  resolvedTolerance,
  type ToleranceDefaults,
  type ToleranceRow,
} from "./tolerance-options";

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

/** A posting's booked cost as stock holds it: its per-unit figure. */
type StockCost = {
  perUnit: BigNumber;
  currency: string;
  differs: boolean;
};

/** The engine's wording for an imbalance, which the write gates read. */
const IMBALANCE = "Transaction does not balance";
/** Python `Decimal`'s default precision, in significant digits. */
const PRECISION = 28;
/** Past the last digit either engine keeps. */
const DUST = new BigNumber("1e-20");

/**
 * Whether the engine's number used all of its precision, 28 significant
 * digits or 28 decimal places, which a quotient that does not end leaves.
 */
export function filled(number: string): boolean {
  const [whole = "", fraction = ""] = number.replace(/^[-+]/u, "").split(".");
  const digits = `${whole}${fraction}`.replace(/^0+/u, "");
  return digits.length >= PRECISION || fraction.length >= PRECISION;
}

/** Whether two figures agree past the engine's and stock's last digits. */
function near(a: BigNumber, b: BigNumber): boolean {
  const slack = BigNumber.max(a.abs(), b.abs()).times("1e-25").plus("1e-27");
  return a.minus(b).abs().isLessThanOrEqualTo(slack);
}

/**
 * A booked posting's cost as stock holds it: `undefined` without one, `null`
 * when it is not booked to a number stock would weigh. A total cost is
 * `total / |units|` at 28 digits (`booking_full.compute_cost_number`), where
 * the engine keeps 29, and a lot booked from one keeps stock's figure in
 * `lots`, so a later sale from it weighs what stock's does.
 */
export function stockCost(
  posting: Posting,
  lots: Map<string, BigNumber>,
): StockCost | null | undefined {
  const cost = posting.cost;
  if (cost === undefined) return undefined;
  const number = cost.number;
  if (
    number === undefined ||
    cost.currency === undefined ||
    posting.units === undefined
  ) {
    return null;
  }
  if (number.kind === "per_unit_from_total") {
    const units = bookedNumber(posting.units.number);
    if (units === undefined || units.isZero()) return null;
    const perUnit = divideWithPythonDecimalContext(number.total, units.abs());
    const differs = !perUnit.isEqualTo(number.per_unit);
    if (differs) lots.set(lotKey(posting, number.per_unit), perUnit);
    return { perUnit, currency: cost.currency, differs };
  }
  if (number.kind === "per_unit") {
    const held =
      lots.size === 0 ? undefined : lots.get(lotKey(posting, number.value));
    return {
      perUnit: held ?? new BigNumber(number.value),
      currency: cost.currency,
      differs: held !== undefined,
    };
  }
  // A total or compound cost the engine did not book.
  return null;
}

/**
 * The units a posting is weighed at for its tolerance: `booking`'s, as stock
 * books them ({@link stockBookedUnits}), or without one the written units.
 */
type Booking = ReadonlyMap<number, Units> | undefined;

/**
 * Whether the engine's numbers leave the transaction off, in a weight
 * currency, by more than stock's tolerance for it on any of `bookings`,
 * where that tolerance is below `ceiling` when one is given. Two engine
 * tolerances pass what stock's refuses. A `*` default: stock takes `*` only
 * for a currency the transaction implies no tolerance for and that has no
 * default of its own (`infer_tolerances` pops it as the fallback), where
 * rustledger 0.24.0 widens every currency to it (w31-routine/229), so `ceiling` is
 * the `*` default. And a cost under `infer_tolerance_from_cost`, whose share
 * stock caps at 0.5 per posting and the engine does not (w31-routine/230), with no
 * ceiling. Such a transaction is weighed again as stock weighs it. One that
 * balances on the engine's numbers, an elided one among them, is not. `DUST`
 * covers the 28th digit, where the two may differ.
 */
function stockImbalance(
  directive: Transaction,
  costs: readonly (StockCost | null | undefined)[],
  multiplier: BigNumber,
  defaults: ToleranceDefaults,
  fromCost: boolean,
  ceiling: BigNumber | undefined,
  bookings: readonly Booking[],
): boolean {
  const sums = new Map<string, BigNumber>();
  for (const [index, posting] of directive.postings.entries()) {
    const units = posting.units && bookedNumber(posting.units.number);
    const cost = costs[index];
    const price = posting.price && bookedNumber(posting.price.number);
    if (units === undefined || (posting.price && price === undefined)) {
      return false;
    }
    const [currency, weight] = cost
      ? [cost.currency, units.times(cost.perUnit)]
      : price
        ? [posting.price!.currency, units.times(price)]
        : [posting.units!.currency, units];
    sums.set(currency, (sums.get(currency) ?? new BigNumber(0)).plus(weight));
  }
  const off = [...sums].filter(([, sum]) => !sum.isZero());
  if (off.length === 0) return false;
  return bookings.some((booking) => {
    const implied = inferPostingTolerances(
      directive.postings.map((posting, index) => {
        const cost = costs[index];
        return {
          units: booking?.get(index) ?? posting.units,
          cost: cost && {
            numbers: [cost.perUnit.toFixed()],
            currency: cost.currency,
          },
          prices: posting.price ? [posting.price] : [],
        };
      }),
      multiplier,
      fromCost,
    );
    return off.some(([currency, sum]) => {
      const tolerance = resolvedTolerance(
        currency,
        implied.get(currency),
        defaults,
      );
      return (
        (ceiling === undefined || tolerance.isLessThan(ceiling)) &&
        sum.abs().plus(DUST).isGreaterThan(tolerance)
      );
    });
  });
}

/** A price as stock's parser leaves it: a total divided into a per-unit one. */
function stockPrice(
  price: NonNullable<PostingAmounts["price"]>,
  units: BigNumber,
): BigNumber | undefined {
  if (price.number === undefined) return undefined;
  if (!price.total) return price.number;
  return units.isZero()
    ? new BigNumber(0)
    : divideWithPythonDecimalContext(price.number, units.abs());
}

/** A posting line as stock reads it, with its text. */
type PostingLine = PostingAmounts & { text: string };

/**
 * A block's posting lines as stock reads them, or `null` when a line that is
 * no metadata, comment or tags does not read as a posting.
 */
function postingLines(block: SourceBlock): PostingLine[] | null {
  const found: PostingLine[] = [];
  for (const { text } of bodyLines(block)) {
    const posting = postingAmounts(text);
    if (posting !== undefined) found.push({ ...posting, text });
    else if (text.trim() !== "" && !NOT_POSTING.test(text)) return null;
  }
  return found;
}

/**
 * A block's posting lines as stock's interpolation reads them
 * ({@link writtenTolerances}), or `undefined` when one does not read.
 */
function writtenBlock(block: SourceBlock): WrittenTolerances | undefined {
  const postings: PostingDecimals[] = [];
  for (const { text } of bodyLines(block)) {
    if (text.trim() === "" || NOT_POSTING.test(text)) continue;
    const posting = postingDecimals(text);
    if (posting === undefined) return undefined;
    postings.push(posting);
  }
  return writtenTolerances(postings);
}

/** Whether a posting line is the account alone, which stock interpolates. */
export const accountAlone = (line: PostingAmounts): boolean =>
  line.units === undefined && !line.cost && line.price === undefined;

/**
 * Whether `lines` may be the source of `directive`, and if so the line each
 * posting is written on: the same accounts in the same order, the same units
 * where written, and the same kind of cost and price, the price stock reads
 * agreeing with the engine's. A sale the engine booked against several lots
 * is one line at cost split into consecutive postings of its account and
 * commodity, at cost, whose units sum to the line's; stock splits it the
 * same way (`booking_method.py`).
 */
function writtenLines(
  lines: readonly PostingLine[],
  directive: Transaction,
): PostingLine[] | null {
  const { postings } = directive;
  const written: PostingLine[] = [];
  for (const line of lines) {
    let sum: BigNumber | undefined;
    do {
      const posting = postings[written.length];
      // A posting the engine could not fill writes nothing (w31-routine/218).
      const units = posting?.units && bookedNumber(posting.units.number);
      if (
        units === undefined ||
        posting!.account !== line.account ||
        line.cost !== (posting!.cost !== undefined) ||
        (sum !== undefined &&
          posting!.units!.currency !==
            postings[written.length - 1]!.units!.currency)
      ) {
        return null;
      }
      if (line.price === undefined || posting!.price === undefined) {
        if (line.price !== undefined || posting!.price !== undefined) {
          return null;
        }
      } else {
        const price = stockPrice(line.price, line.units ?? units);
        // A price that leaves its currency out at a cost takes the cost's
        // (w31-routine/300).
        const currency =
          line.price.currency ??
          (line.cost ? posting!.cost?.currency : undefined);
        if (
          currency !== posting!.price.currency ||
          price === undefined ||
          !near(price, new BigNumber(posting!.price.number))
        ) {
          return null;
        }
      }
      sum = sum === undefined ? units : sum.plus(units);
      written.push(line);
    } while (
      line.cost &&
      line.units !== undefined &&
      !line.units.isEqualTo(sum) &&
      written.length < postings.length
    );
    if (line.units !== undefined && !line.units.isEqualTo(sum)) return null;
  }
  return written.length === postings.length ? written : null;
}

/**
 * Finds a transaction's block: the first unclaimed block that day, in include
 * order, that {@link writtenLines} writes it and `accepts` accepts when it is
 * given, with the line of each posting and its text.
 * Blocks are indexed by date once, only those `keep` keeps when it is given.
 */
export function blockFinder(
  files: FileMap,
  entryPoint: string,
  keep?: (date: string, block: SourceBlock) => boolean,
) {
  const index = indexBlocks(files);
  const byDate = new Map<string, Array<{ file: string; block: SourceBlock }>>();
  for (const file of includeTraversalOrder(files, entryPoint)) {
    for (const block of index.blocks(file)) {
      const date = sourceDateOf(block.text);
      if (date === undefined || (keep !== undefined && !keep(date, block))) {
        continue;
      }
      const list = byDate.get(date) ?? [];
      list.push({ file, block });
      byDate.set(date, list);
    }
  }
  const claimed = new Set<SourceBlock>();
  const read = new Map<SourceBlock, PostingLine[] | null>();
  return (
    directive: Transaction,
    accepts?: (block: SourceBlock) => boolean,
  ) => {
    for (const { file, block } of byDate.get(directive.date) ?? []) {
      if (claimed.has(block) || (accepts && !accepts(block))) continue;
      let lines = read.get(block);
      if (lines === undefined) {
        lines = postingLines(block);
        read.set(block, lines);
      }
      const written = lines === null ? null : writtenLines(lines, directive);
      if (written === null) continue;
      claimed.add(block);
      return { file, block, line: block.startLine + 1, lines: written };
    }
    return null;
  };
}

/**
 * Stock Beancount turns a total into a per-unit figure before it weighs the
 * posting: the parser divides a `@@` total price by `|units|`, and booking
 * divides a `{{…}}` total cost, each in Python's `Decimal` context (28
 * significant digits, half-even). The posting weighs units × that figure,
 * rounded again, and the residual sums the weights, rounded at each step. So
 * `3 EUR @@ 100 USD` weighs 99.99999999999999999999999999 USD, a whole-number
 * cash leg of `-100 USD` leaves `-1E-26`, and with no tolerance implied stock
 * refuses the transaction. rustledger 0.24.0 weighs the total at face value,
 * so the same text read clean on every surface (w31-routine/174). A sale at cost from
 * a lot bought with a total cost weighs stock's 28-digit per-unit figure too.
 *
 * Stock's tolerance follows the same figures: with `infer_tolerance_from_cost`
 * a total price widens its currency by units' half-unit × the per-unit price,
 * where the engine takes the total, so `10.5 EUR @@ 21 USD` against
 * `-20.7 USD` read clean here and stock refuses it. Stock also caps each
 * cost's share at 0.5 (`MAXIMUM_TOLERANCE`), which the engine does not, so
 * `10.7 QAX {101 USD}` against `-1081.3 USD` widened USD by 5.05 here, where
 * stock's 0.5 refuses the -0.6 left over (w31-routine/230).
 *
 * The rule recomputes stock's residual and tolerance for each transaction
 * where the figures can differ: a total cost that does not divide into 28
 * digits, a sale from such a lot, and a price that used all of the engine's
 * precision, or any price with fractional units under
 * `infer_tolerance_from_cost`; and, under that option, a cost with fractional
 * units in a transaction the engine's numbers leave off by more than stock's
 * capped tolerance. A price's kind is read from its source line, since the
 * engine's stream carries a `@@` as the per-unit price. A
 * transaction is left alone when its block is not found, when it elides an
 * amount (stock interpolates it to balance) other than as below, when it is
 * not booked, and when the engine already reports its imbalance. Otherwise
 * each currency off by more than its tolerance is reported on the
 * transaction's line, in the
 * engine's words and code, so a write is refused `UNBALANCED` as for any
 * other imbalance.
 *
 * The same recheck covers a `*` in `inferred_tolerance_default`: stock reads
 * it only as the fallback for a currency the transaction implies no
 * tolerance for and that has no default of its own, and never widens one it
 * does; the engine widens every currency to it. So under `*:0.01` a one-cent
 * typo (`25.30 USD` against `-25.31 USD`) and under the hosted `*:0.001` a
 * split `3 × 33.333 USD` against `-100 USD` read clean here, where stock
 * refuses both (w31-routine/229). A transaction the engine's numbers leave off by
 * more than stock's tolerance, where that tolerance is below the `*`
 * default, is rechecked.
 *
 * A sale that takes a whole lot is booked at the lot's units, where the
 * engine keeps the written ones ({@link stockBookedUnits}), and its tolerance
 * read from them: under `infer_tolerance_from_cost`, after `6.0 QAY {465 USD}`,
 * `-6 QAY {}` against `2789.6 USD` widens USD by 0.5 in stock and none in
 * the engine, and after `6 QAY {465 USD}`, `-6.0 QAY {}` against the same
 * leg the other way round (w31-routine/231). Such a transaction is rechecked when
 * it is off on either set of units, under the option or beside a posting of
 * the same commodity without a cost (the units' own tolerance is all they
 * move otherwise). Where stock balances it, an imbalance the engine reports
 * on its line is withdrawn, when the written units alone leave it off; where
 * stock does not, the residual is reported as above. A sale the engine
 * splits across lots is found by its one written line.
 *
 * Stock fills an elided leg before it books, rounding it to the tolerance of
 * the lines as written (`booking_full._book`), and validates on the units it
 * books, the filled leg left out. Under the option, after `2 QAY {101 USD}`,
 * `-2.00 QAY {} @ 240.31 USD` against `480.62 USD` fills `Income:Gains`
 * `-279 USD` (the price widens USD to 0.5), books the sale `-2`, and refuses
 * the `-0.38` left over at 0.005, where the engine filled `-278.62` (w31-routine/232).
 * A sale the engine splits across lots does the same: each leg's units imply
 * their own tolerance, not the written line's. So a transaction that elides
 * one leg, the account alone, beside such a sale is weighed with stock's
 * number for the leg. Its residual is reported where stock refuses it, and
 * where stock balances it the engine's imbalance on its line is withdrawn,
 * since the engine rounds the leg its own way. Stock's number is returned in
 * `booked` for `sellgains`. Beside a cost of 28 digits, a lot bought with a
 * total, stock weighs each product rounded to 28 digits where the engine keeps
 * it whole, and the residual beside a rounded leg can sit either side of the
 * tolerance by the 28th digit, so such a transaction is weighed the same way
 * (w31-routine/234). `booked-fills.ts` writes stock's number into the stream where the
 * engine fills another beside a cost booking picks.
 *
 * `directives` is the stream after plugins, as stock validates it; `errors`
 * are the ones found so far, and `booked` the units stock books where they
 * differ. The result is the errors to add, the engine's own to withdraw, and
 * `booked` with each elided leg stock fills otherwise.
 * Remove the rule when the engine weighs a total as stock does, caps a
 * cost's share, stops letting `*` widen an implied tolerance and books a
 * whole lot at its units; the live checks in `scripts/verify-rustledger.ts`
 * and `scripts/wildcard-tolerance.ts` show when.
 */
export function totalRoundingErrors(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
  booked: BookedUnits = stockBookedUnits(directives, errors, files, entryPoint),
): {
  errors: BeancountError[];
  withdrawn: Set<BeancountError>;
  booked: BookedUnits;
} {
  const options = toleranceOptions(files[entryPoint]);
  const { fromCost, defaults, multiplier } = options;
  const star = defaults.get("*");
  const wildcard = star !== undefined && star.isGreaterThan(0);
  const lots = new Map<string, BigNumber>();
  let unbooked: Set<DirectiveJson> | undefined;
  let find: ReturnType<typeof blockFinder> | undefined;
  /** The engine's imbalances, by file and line. */
  let imbalances: Map<string, BeancountError[]> | undefined;
  const found: BeancountError[] = [];
  const withdrawn = new Set<BeancountError>();
  /** `booked`, with each elided leg stock fills otherwise than the engine. */
  let withFills: Map<DirectiveJson, ReadonlyMap<number, Units>> | undefined;
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const costs = directive.postings.map((posting) => stockCost(posting, lots));
    if (costs.includes(null)) continue;
    const rebooked = booked.get(directive);
    const fractional = (index: number) => {
      const units = rebooked?.get(index) ?? directive.postings[index]!.units;
      return units !== undefined && impliedDecimals(units.number) > 0;
    };
    const capped =
      fromCost &&
      directive.postings.some(
        ({ cost }, index) => cost !== undefined && fractional(index),
      );
    const weighed = (ceiling: BigNumber | undefined, bookings: Booking[]) =>
      stockImbalance(
        directive,
        costs,
        multiplier,
        defaults,
        fromCost,
        ceiling,
        bookings,
      );
    const rebooks =
      rebooked !== undefined &&
      (fromCost || besideUncosted(directive, rebooked));
    // Booked units that may imply another tolerance than the written line,
    // beside a leg the transaction elides: stock fills the leg from the
    // written lines before it books (w31-routine/232). A cost of 28 digits, which
    // stock weighs rounded to 28 digits where the engine keeps the product,
    // leaves the residual off the engine's by the 28th digit, which can tip
    // it past the tolerance, beside a filled leg (w31-routine/234) or not: a lot
    // bought with a total is booked at stock's figure (w31-routine/334).
    const rounded = costs.some(
      (cost) => cost && (cost.differs || filled(cost.perUnit.toFixed())),
    );
    const mayElide = rebooks || (fromCost && splitAtCost(directive)) || rounded;
    const suspect =
      rounded ||
      directive.postings.some(
        ({ price, units }, index) =>
          price !== undefined &&
          units !== undefined &&
          (filled(price.number) || (fromCost && fractional(index))),
      ) ||
      (rebooks
        ? // Off on the units stock books, or on the written ones the engine
          // weighed: either may refuse it where the other does not.
          weighed(undefined, [rebooked, undefined])
        : (capped || wildcard) &&
          weighed(capped ? undefined : star, [undefined]));
    if (!suspect && !mayElide) continue;
    unbooked ??= new Set(unbookedTransactions(errors, directives));
    if (unbooked.has(directive)) continue;
    find ??= blockFinder(files, entryPoint);
    const at = find(directive);
    if (at === null) continue;
    const elided = at.lines.flatMap((line, index) =>
      line.units === undefined ? [index] : [],
    );
    if (
      elided.length === 0
        ? !suspect
        : !mayElide || elided.length > 1 || !accountAlone(at.lines[elided[0]!]!)
    ) {
      continue;
    }
    /** The posting stock interpolates, which `infer_tolerances` skips. */
    const auto = elided[0];

    const weights: Array<[string, BigNumber]> = [];
    const rows: ToleranceRow[] = [];
    directive.postings.forEach((posting, index) => {
      const cost = costs[index];
      const line = at.lines[index]!;
      const price =
        line.price &&
        stockPrice(
          line.price,
          line.units ?? new BigNumber(posting.units!.number),
        );
      weights.push(stockWeight(posting, cost, line));
      rows.push({
        units: index === auto ? null : posting.units,
        cost: cost && {
          numbers: [cost.perUnit.toFixed()],
          currency: cost.currency,
        },
        prices:
          price === undefined
            ? []
            : [{ number: price.toFixed(), currency: posting.price!.currency }],
      });
    });
    if (auto !== undefined) {
      const filled = stockFilled(
        weights,
        auto,
        () => writtenBlock(at.block),
        options,
      );
      if (filled === undefined) continue;
      const [currency, engine] = weights[auto]!;
      weights[auto] = [currency, filled.value];
      if (!filled.value.isEqualTo(engine)) {
        withFills ??= new Map(booked);
        withFills.set(
          directive,
          new Map(rebooked).set(auto, {
            number: filled.value.toFixed(Math.max(0, -filled.exponent)),
            currency,
          }),
        );
      }
    }
    const sums = weightSums(weights);
    /** The currencies off by more than the tolerance `booking` implies. */
    const offOn = (booking: Booking) => {
      const implied = inferPostingTolerances(
        booking === undefined
          ? rows
          : rows.map((row, index) => ({
              ...row,
              units: booking.get(index) ?? row.units,
            })),
        multiplier,
        fromCost,
      );
      return [...sums].filter(([currency, sum]) =>
        sum
          .abs()
          .isGreaterThan(
            resolvedTolerance(currency, implied.get(currency), defaults),
          ),
      );
    };
    const off = offOn(rebooked);
    if (
      off.length === 0 &&
      rebooked === undefined &&
      auto === undefined &&
      !rounded
    ) {
      continue;
    }
    imbalances ??= imbalancesByLine(errors);
    const raised = imbalances.get(`${at.file}\u0000${at.line}`) ?? [];
    if (off.length === 0) {
      // Stock balances it on the units it books; the engine weighed the
      // written ones, and gives way where they alone leave it off. Beside
      // an elided leg the engine's own number may leave it off too.
      if (
        raised.length > 0 &&
        (auto !== undefined || rounded || offOn(undefined).length > 0)
      ) {
        raised.forEach((error) => withdrawn.add(error));
      }
      continue;
    }
    if (raised.length > 0) {
      // The engine weighed a cost of 28 digits whole: stock's residual stands.
      if (!rounded) continue;
      raised.forEach((error) => withdrawn.add(error));
    }
    for (const [currency, sum] of off) {
      found.push({
        message: `${IMBALANCE}: residual ${sum.toFixed()} ${currency}`,
        code: "E3001",
        phase: "validate",
        hint: null,
        file: at.file,
        line: at.line,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      });
    }
  }
  return { errors: found, withdrawn, booked: withFills ?? booked };
}

/**
 * A booked posting's weight as `convert.get_weight` gives it, from its
 * `cost` as stock holds it ({@link stockCost}) and its written `line`: units
 * × the per-unit cost, else × the price stock's parser leaves, else the
 * units. Every product is a `Decimal` operation, so it holds 28 digits.
 */
export function stockWeight(
  posting: Posting,
  cost: StockCost | null | undefined,
  line: PostingAmounts,
): [string, BigNumber] {
  const units = new BigNumber(posting.units!.number);
  if (cost) {
    return [
      cost.currency,
      roundWithPythonDecimalContext(units.times(cost.perUnit)),
    ];
  }
  const price = line.price && stockPrice(line.price, line.units ?? units);
  return price === undefined
    ? [posting.units!.currency, units]
    : [
        posting.price!.currency,
        roundWithPythonDecimalContext(units.times(price)),
      ];
}

/**
 * `Inventory.add_amount` over `weights` but the one at `skip`: each sum is a
 * `Decimal` operation, so it holds 28 digits, and a position that nets to
 * zero is dropped.
 */
function weightSums(
  weights: ReadonlyArray<readonly [string, BigNumber]>,
  skip?: number,
): Map<string, BigNumber> {
  const sums = new Map<string, BigNumber>();
  weights.forEach(([currency, weight], index) => {
    if (index === skip) return;
    const before = sums.get(currency);
    const sum =
      before === undefined
        ? weight
        : roundWithPythonDecimalContext(before.plus(weight));
    if (sum.isZero()) sums.delete(currency);
    else sums.set(currency, sum);
  });
  return sums;
}

/**
 * The number stock books for the elided posting at `auto`: the other
 * postings' `weights` owed in its one currency, rounded to the tolerance of
 * the lines as written (`booking_full._book` infers it from `entry.postings`
 * before booking), the lines `written` reads ({@link writtenBlock}).
 * `undefined` when the residual is in no currency or two, the engine filled
 * another, or the text does not give it.
 */
export function stockFilled(
  weights: ReadonlyArray<readonly [string, BigNumber]>,
  auto: number,
  written: () => WrittenTolerances | undefined,
  options: InterpolationOptions,
): Decimal | undefined {
  const residual = weightSums(weights, auto);
  if (residual.size !== 1) return undefined;
  const [[currency, left]] = [...residual] as [[string, BigNumber]];
  const lines = written();
  if (lines === undefined || weights[auto]![0] !== currency) return undefined;
  const owed = { value: left.negated(), exponent: -left.dp()! };
  const rounded = quantized(
    owed,
    interpolationTolerance(currency, lines, options),
  );
  return rounded === null ? undefined : (rounded ?? owed);
}

/**
 * Whether two postings at cost hold one commodity in one account, as the legs
 * of a sale the engine split across lots do: each leg's units imply their
 * own tolerance, where stock's interpolation read the one written line's.
 */
function splitAtCost(directive: Transaction): boolean {
  const seen = new Set<string>();
  for (const { account, cost, units } of directive.postings) {
    if (cost === undefined || units === undefined) continue;
    const key = `${account}\u0000${units.currency}`;
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

/**
 * Whether a posting `rebooked` changes is beside a posting of its commodity
 * without a cost: without `infer_tolerance_from_cost`, its units' tolerance
 * widens only that commodity, which only such a posting weighs in.
 */
function besideUncosted(
  directive: Transaction,
  rebooked: ReadonlyMap<number, Units>,
): boolean {
  return [...rebooked.values()].some(({ currency }) =>
    directive.postings.some(
      ({ cost, units }) => cost === undefined && units?.currency === currency,
    ),
  );
}

/** The engine's imbalances, by file and line. */
function imbalancesByLine(
  errors: readonly BeancountError[],
): Map<string, BeancountError[]> {
  const byLine = new Map<string, BeancountError[]>();
  for (const error of errors) {
    if (!error.message.startsWith(IMBALANCE)) continue;
    const key = `${error.file}\u0000${error.line}`;
    const list = byLine.get(key) ?? [];
    list.push(error);
    byLine.set(key, list);
  }
  return byLine;
}
