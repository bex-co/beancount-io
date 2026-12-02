import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { bodyLines, indexBlocks, NOT_POSTING } from "./block-index";
import { unbookedTransactions } from "./book-errors";
import {
  bookedNumber,
  divideWithPythonDecimalContext,
  roundWithPythonDecimalContext,
} from "./decimal-context";
import { postingAmounts, type PostingAmounts } from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import { includeTraversalOrder, type SourceBlock } from "./source-slice";
import {
  impliedDecimals,
  inferPostingTolerances,
  resolvedTolerance,
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
  scanToleranceMultiplier,
  type ToleranceDefaults,
  type ToleranceRow,
} from "./tolerance-options";

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

/** A posting's booked cost as stock holds it: its per-unit figure. */
type StockCost = { perUnit: BigNumber; currency: string; differs: boolean };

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
function filled(number: string): boolean {
  const [whole = "", fraction = ""] = number.replace(/^[-+]/u, "").split(".");
  const digits = `${whole}${fraction}`.replace(/^0+/u, "");
  return digits.length >= PRECISION || fraction.length >= PRECISION;
}

/** Whether two figures agree past the engine's and stock's last digits. */
function near(a: BigNumber, b: BigNumber): boolean {
  const slack = BigNumber.max(a.abs(), b.abs()).times("1e-25").plus("1e-27");
  return a.minus(b).abs().isLessThanOrEqualTo(slack);
}

/** A lot as a reduction books it: what it holds and its cost, date and label. */
const lotKey = (posting: Posting, perUnit: string): string =>
  [
    posting.units?.currency,
    posting.cost?.currency,
    perUnit,
    posting.cost?.date ?? "",
    posting.cost?.label ?? "",
  ].join("\u0000");

/**
 * A booked posting's cost as stock holds it: `undefined` without one, `null`
 * when it is not booked to a number stock would weigh. A total cost is
 * `total / |units|` at 28 digits (`booking_full.compute_cost_number`), where
 * the engine keeps 29, and a lot booked from one keeps stock's figure in
 * `lots`, so a later sale from it weighs what stock's does.
 */
function stockCost(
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
 * Whether the engine's numbers leave the transaction off, in a weight
 * currency, by more than stock's tolerance for it, where that tolerance is
 * below `ceiling` when one is given. Two engine tolerances pass what stock's
 * refuses. A `*` default: stock takes `*` only for a currency the transaction
 * implies no tolerance for and that has no default of its own
 * (`infer_tolerances` pops it as the fallback), where rustledger 0.24.0
 * widens every currency to it (w31/229), so `ceiling` is the `*` default.
 * And a cost under `infer_tolerance_from_cost`, whose share stock caps at 0.5
 * per posting and the engine does not (w31/230), with no ceiling. Such a
 * transaction is weighed again as stock weighs it. One that balances on the
 * engine's numbers, an elided one among them, is not. `DUST` covers the 28th
 * digit, where the two may differ.
 */
function stockImbalance(
  directive: Transaction,
  costs: readonly (StockCost | null | undefined)[],
  multiplier: BigNumber,
  defaults: ToleranceDefaults,
  fromCost: boolean,
  ceiling: BigNumber | undefined,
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
  const implied = inferPostingTolerances(
    directive.postings.map((posting, index) => {
      const cost = costs[index];
      return {
        units: posting.units,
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

/**
 * A block's posting lines as stock reads them, or `null` when a line that is
 * no metadata, comment or tags does not read as a posting.
 */
function postingLines(block: SourceBlock): PostingAmounts[] | null {
  const found: PostingAmounts[] = [];
  for (const { text } of bodyLines(block)) {
    const posting = postingAmounts(text);
    if (posting !== undefined) found.push(posting);
    else if (text.trim() !== "" && !NOT_POSTING.test(text)) return null;
  }
  return found;
}

/**
 * Whether `lines` may be the source of `directive`: the same accounts in the
 * same order, the same units where written, and the same kind of cost and
 * price, the price stock reads agreeing with the engine's.
 */
function writes(lines: readonly PostingAmounts[], directive: Transaction) {
  return (
    lines.length === directive.postings.length &&
    lines.every((line, at) => {
      const posting = directive.postings[at]!;
      if (line.account !== posting.account || posting.units === undefined) {
        return false;
      }
      // A posting the engine could not fill writes nothing (w31/218).
      const units = bookedNumber(posting.units.number);
      if (units === undefined) return false;
      if (line.units !== undefined && !line.units.isEqualTo(units)) {
        return false;
      }
      if (line.cost !== (posting.cost !== undefined)) return false;
      if (line.price === undefined || posting.price === undefined) {
        return line.price === undefined && posting.price === undefined;
      }
      const price = stockPrice(line.price, units);
      return (
        line.price.currency === posting.price.currency &&
        price !== undefined &&
        near(price, new BigNumber(posting.price.number))
      );
    })
  );
}

/**
 * Finds a transaction's block: the first unclaimed block that day, in include
 * order, that {@link writes} it. Blocks are indexed by date once.
 */
function blockFinder(files: FileMap, entryPoint: string) {
  const index = indexBlocks(files);
  const byDate = new Map<string, Array<{ file: string; block: SourceBlock }>>();
  for (const file of includeTraversalOrder(files, entryPoint)) {
    for (const block of index.blocks(file)) {
      const date = sourceDateOf(block.text);
      if (date === undefined) continue;
      const list = byDate.get(date) ?? [];
      list.push({ file, block });
      byDate.set(date, list);
    }
  }
  const claimed = new Set<SourceBlock>();
  const read = new Map<SourceBlock, PostingAmounts[] | null>();
  return (directive: Transaction) => {
    for (const { file, block } of byDate.get(directive.date) ?? []) {
      if (claimed.has(block)) continue;
      let lines = read.get(block);
      if (lines === undefined) {
        lines = postingLines(block);
        read.set(block, lines);
      }
      if (lines === null || !writes(lines, directive)) continue;
      claimed.add(block);
      return { file, line: block.startLine + 1, lines };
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
 * so the same text read clean on every surface (w31/174). A sale at cost from
 * a lot bought with a total cost weighs stock's 28-digit per-unit figure too.
 *
 * Stock's tolerance follows the same figures: with `infer_tolerance_from_cost`
 * a total price widens its currency by units' half-unit × the per-unit price,
 * where the engine takes the total, so `10.5 EUR @@ 21 USD` against
 * `-20.7 USD` read clean here and stock refuses it. Stock also caps each
 * cost's share at 0.5 (`MAXIMUM_TOLERANCE`), which the engine does not, so
 * `10.7 QAX {101 USD}` against `-1081.3 USD` widened USD by 5.05 here, where
 * stock's 0.5 refuses the -0.6 left over (w31/230).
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
 * amount (stock interpolates it to balance), when it is not booked, and when
 * the engine already reports its imbalance. Otherwise each currency off by
 * more than its tolerance is reported on the transaction's line, in the
 * engine's words and code, so a write is refused `UNBALANCED` as for any
 * other imbalance.
 *
 * The same recheck covers a `*` in `inferred_tolerance_default`: stock reads
 * it only as the fallback for a currency the transaction implies no
 * tolerance for and that has no default of its own, and never widens one it
 * does; the engine widens every currency to it. So under `*:0.01` a one-cent
 * typo (`25.30 USD` against `-25.31 USD`) and under the hosted `*:0.001` a
 * split `3 × 33.333 USD` against `-100 USD` read clean here, where stock
 * refuses both (w31/229). A transaction the engine's numbers leave off by
 * more than stock's tolerance, where that tolerance is below the `*`
 * default, is rechecked.
 *
 * `directives` is the stream after plugins, as stock validates it; `errors`
 * are the ones found so far. Remove the rule when the engine weighs a total
 * as stock does, caps a cost's share and stops letting `*` widen an implied
 * tolerance; the live checks in `scripts/verify-rustledger.ts` and
 * `scripts/wildcard-tolerance.ts` show when.
 */
export function totalRoundingErrors(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const options = [files[entryPoint] ?? ""];
  const fromCost = scanInferToleranceFromCost(options);
  const defaults = scanInferredToleranceDefaults(options);
  const star = defaults.get("*");
  const wildcard = star !== undefined && star.isGreaterThan(0);
  const lots = new Map<string, BigNumber>();
  let unbooked: Set<DirectiveJson> | undefined;
  let find: ReturnType<typeof blockFinder> | undefined;
  let multiplier: BigNumber | undefined;
  const found: BeancountError[] = [];
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const costs = directive.postings.map((posting) => stockCost(posting, lots));
    if (costs.includes(null)) continue;
    const capped =
      fromCost &&
      directive.postings.some(
        ({ cost, units }) =>
          cost !== undefined &&
          units !== undefined &&
          impliedDecimals(units.number) > 0,
      );
    const suspect =
      costs.some((cost) => cost?.differs === true) ||
      directive.postings.some(
        ({ price, units }) =>
          price !== undefined &&
          units !== undefined &&
          (filled(price.number) ||
            (fromCost && impliedDecimals(units.number) > 0)),
      ) ||
      ((capped || wildcard) &&
        stockImbalance(
          directive,
          costs,
          (multiplier ??= scanToleranceMultiplier(options)),
          defaults,
          fromCost,
          capped ? undefined : star,
        ));
    if (!suspect) continue;
    unbooked ??= new Set(unbookedTransactions(errors, directives));
    if (unbooked.has(directive)) continue;
    find ??= blockFinder(files, entryPoint);
    const at = find(directive);
    if (at === null || at.lines.some((line) => line.units === undefined)) {
      continue;
    }

    // `convert.get_weight`, then `Inventory.add_amount`: every product and
    // sum is a `Decimal` operation, so each holds 28 digits.
    const sums = new Map<string, BigNumber>();
    const rows: ToleranceRow[] = [];
    directive.postings.forEach((posting, index) => {
      const units = new BigNumber(posting.units!.number);
      const cost = costs[index];
      const written = at.lines[index]!.price;
      const price = written && stockPrice(written, units);
      const [currency, weight] = cost
        ? [
            cost.currency,
            roundWithPythonDecimalContext(units.times(cost.perUnit)),
          ]
        : price !== undefined
          ? [
              posting.price!.currency,
              roundWithPythonDecimalContext(units.times(price)),
            ]
          : [posting.units!.currency, units];
      const before = sums.get(currency);
      const sum =
        before === undefined
          ? weight
          : roundWithPythonDecimalContext(before.plus(weight));
      // A position that nets to zero is dropped.
      if (sum.isZero()) sums.delete(currency);
      else sums.set(currency, sum);
      rows.push({
        units: posting.units,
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
    const implied = inferPostingTolerances(
      rows,
      (multiplier ??= scanToleranceMultiplier(options)),
      fromCost,
    );
    const off = [...sums].filter(([currency, sum]) =>
      sum
        .abs()
        .isGreaterThan(
          resolvedTolerance(currency, implied.get(currency), defaults),
        ),
    );
    if (off.length === 0) continue;
    const raised = errors.some(
      (error) =>
        error.file === at.file &&
        error.line === at.line &&
        error.message.startsWith(IMBALANCE),
    );
    if (raised) continue;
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
  return found;
}
