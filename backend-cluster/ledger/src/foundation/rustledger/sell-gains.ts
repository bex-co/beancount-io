import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { deriveReportAccounts } from "./beancount-options";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
} from "./block-index";
import type { BookedUnits } from "./booked-units";
import { bookedNumber } from "./decimal-context";
import { beancountPluginRuns } from "./plugins/collect-plugins";
import { isUnbookedDirective } from "./plugins/provenance";
import {
  divided,
  fitted,
  postingDecimals,
  type Decimal,
  type PostingDecimals,
} from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import {
  includeTraversalOrder,
  isTransactionBlock,
  type SourceBlock,
} from "./source-slice";
import {
  inferPostingTolerances,
  resolvedTolerance,
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
  scanToleranceMultiplier,
  type ToleranceRow,
} from "./tolerance-options";

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

type Money = Map<string, Decimal>;

const scaleOf = (text: string): number => text.split(".")[1]?.length ?? 0;
const dec = (text: string): Decimal => ({
  value: new BigNumber(text),
  exponent: -scaleOf(text),
});
/** `Decimal.__mul__`, held to Python's 28 significant digits. */
const mul = (a: Decimal, b: Decimal): Decimal =>
  fitted(a.value.times(b.value), a.exponent + b.exponent);
/** `Decimal.__add__`, held to Python's 28 significant digits. */
const add = (a: Decimal, b: Decimal): Decimal =>
  fitted(a.value.plus(b.value), Math.min(a.exponent, b.exponent));
const negated = ({ value, exponent }: Decimal): Decimal => ({
  value: value.negated(),
  exponent,
});
const absolute = ({ value, exponent }: Decimal): Decimal => ({
  value: value.abs(),
  exponent,
});
const numberText = ({ value, exponent }: Decimal): string =>
  value.toFixed(Math.max(0, -exponent));

/** `Inventory.add_amount`: a position that nets to zero is dropped. */
function addTo(money: Money, currency: string, amount: Decimal): void {
  const before = money.get(currency);
  const sum = before === undefined ? amount : add(before, amount);
  if (sum.value.isZero()) money.delete(currency);
  else money.set(currency, sum);
}

/** `str(Inventory)`: positions by currency, in parentheses. */
function show(money: Money): string {
  const parts = [...money.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([currency, amount]) => `${numberText(amount)} ${currency}`);
  return `(${parts.join(", ")})`;
}

const text = (value: BigNumber.Value | undefined | null) =>
  value === undefined || value === null ? undefined : String(value);

/**
 * What stock knows of a booked posting that the engine's stream does not
 * carry, read from its line: whether booking interpolated it, and the
 * per-unit price stock's parser made of a `@@` total.
 */
interface Written {
  /**
   * An amount left out (the account alone, or a currency alone) or a price
   * without its number: stock's booking fills it in and marks the posting
   * `__automatic__`, and `infer_tolerances` skips it.
   */
  interpolated: boolean;
  /**
   * A `@@` total divided by the line's `|units|` in Python's `Decimal`
   * context, as stock's parser does before booking. The engine keeps 29
   * digits of a one-lot quotient where stock keeps 28, and spells an exact
   * one at another exponent (`2466.9650` for stock's `2466.965`).
   */
  price?: Decimal;
}

/** Whether a booked posting's units are the ones a line writes. */
const writesUnits = (read: PostingDecimals, posting: Posting): boolean => {
  if (read.units.number === undefined || posting.units === undefined) {
    return false;
  }
  const units = bookedNumber(posting.units.number);
  return units !== undefined && read.units.number.value.isEqualTo(units);
};

/** Whether two non-negative magnitudes agree past 28-digit rounding. */
function nearUnits(a: BigNumber, b: BigNumber): boolean {
  const slack = BigNumber.max(a.abs(), b.abs()).times("1e-25").plus("1e-27");
  return a.minus(b).abs().isLessThanOrEqualTo(slack);
}

/**
 * Matches each booked posting of `postings` against a transaction block's
 * parsed posting lines (`lines`), returning the `Written` details per posting
 * or `null` when the block cannot be the source of this `sellgains` candidate:
 *  - every cost posting in the block carries a numbered price (skipping buys,
 *    numberless `@ USD` prices, and mixed-cost transactions `sellgains` skips);
 *  - every cost posting of `postings` maps to a cost line of its account (and
 *    units/price currencies and sign where written), with split-lot legs
 *    sharing one cost line until its units are used up;
 *  - every cost line of the block is accounted for, and its written units
 *    magnitude matches the sum of its booked legs when both carry units.
 *
 * Non-cost postings read the first unused line of their account that writes
 * their units, else the line that leaves them out (`interpolated: true`).
 */
function matchWrittenPostings(
  lines: ReadonlyArray<{ line: number; read: PostingDecimals }>,
  postings: readonly Posting[],
): Array<Written | undefined> | null {
  let costCount = 0;
  for (const { read } of lines) {
    if (read.cost === undefined) continue;
    if (read.price?.number === undefined) return null;
    costCount += 1;
  }
  if (costCount === 0) return null;

  const used = new Set<number>();
  const touchedCost = new Set<number>();
  // Magnitude consumed from each cost line by the legs assigned to it so far.
  const booked = new Map<number, BigNumber>();
  const exactCost = new Map<number, boolean>();
  const lineOf = (posting: Posting): number => {
    const postingUnits =
      posting.units === undefined
        ? undefined
        : bookedNumber(posting.units.number);
    const candidates = lines
      .map(({ read }, index) => ({ read, index }))
      .filter(
        ({ read, index }) =>
          read.account === posting.account &&
          !used.has(index) &&
          (read.cost !== undefined) === (posting.cost !== undefined),
      );
    if (posting.cost) {
      const found = candidates.find(({ read }) => {
        if (
          read.units.currency !== undefined &&
          posting.units?.currency !== undefined &&
          read.units.currency !== posting.units.currency
        ) {
          return false;
        }
        if (
          read.price?.currency !== undefined &&
          posting.price?.currency !== undefined &&
          read.price.currency !== posting.price.currency
        ) {
          return false;
        }
        const lineUnits = read.units.number?.value;
        return (
          lineUnits === undefined ||
          postingUnits === undefined ||
          lineUnits.isZero() ||
          postingUnits.isZero() ||
          lineUnits.isNegative() === postingUnits.isNegative()
        );
      });
      if (found === undefined) return -1;
      touchedCost.add(found.index);
      const written = found.read.units.number?.value.abs();
      // A posting the engine could not fill has an empty number (w31-routine/218).
      if (written === undefined || postingUnits === undefined) {
        exactCost.set(found.index, false);
        used.add(found.index);
      } else {
        if (!exactCost.has(found.index)) exactCost.set(found.index, true);
        const total = (booked.get(found.index) ?? new BigNumber(0)).plus(
          postingUnits.abs(),
        );
        booked.set(found.index, total);
        if (
          total.isGreaterThanOrEqualTo(written) ||
          nearUnits(written, total)
        ) {
          used.add(found.index);
        }
      }
      return found.index;
    }
    const exact = candidates.find(({ read }) => writesUnits(read, posting));
    if (exact !== undefined) {
      used.add(exact.index);
      return exact.index;
    }
    return (
      candidates.find(({ read }) => read.units.number === undefined)?.index ??
      -1
    );
  };
  const written: Array<Written | undefined> = [];
  for (const posting of postings) {
    const index = lineOf(posting);
    if (index === -1) {
      if (posting.cost) return null;
      written.push(undefined);
      continue;
    }
    const { units, price } = lines[index]!.read;
    const item: Written = {
      interpolated:
        units.number === undefined ||
        (price !== undefined && price.number === undefined),
    };
    if (price?.total && price.number !== undefined && units.number) {
      // `ZERO if units.number == ZERO else price_number / abs(units.number)`
      item.price = units.number.value.isZero()
        ? { value: new BigNumber(0), exponent: 0 }
        : divided(absolute(price.number), absolute(units.number))!;
    }
    written.push(item);
  }
  if (touchedCost.size !== costCount) return null;
  for (const index of touchedCost) {
    if (exactCost.get(index) !== true) continue;
    const writtenAbs = lines[index]!.read.units.number!.value.abs();
    const bookedAbs = booked.get(index)!;
    if (!nearUnits(writtenAbs, bookedAbs)) return null;
  }
  return written;
}

/**
 * Finds the source transaction block of each `sellgains` candidate: the first
 * unclaimed transaction block on `directive.date`, in include order, whose
 * parsed postings satisfy {@link matchWrittenPostings}. Prefers a matching
 * header narration before falling back to posting-only matching, and ignores
 * non-transaction directives, comments, metadata, inline comments, cost labels,
 * and multiline string continuations (w31-routine/607).
 */
function saleLocator(files: FileMap, entryPoint: string) {
  const index = indexBlocks(files);
  const order = includeTraversalOrder(files, entryPoint);
  const claimed = new Set<SourceBlock>();
  const parsed = new Map<
    SourceBlock,
    Array<{ line: number; read: PostingDecimals }> | null
  >();
  let days:
    Map<string, Array<{ file: string; block: SourceBlock }>> | undefined;
  const day = (date: string) => {
    if (days === undefined) {
      days = new Map();
      for (const file of order) {
        for (const block of index.blocks(file)) {
          if (!block.isDated || !isTransactionBlock(block)) continue;
          const dated = sourceDateOf(block.text);
          if (dated === undefined) continue;
          const list = days.get(dated) ?? [];
          list.push({ file, block });
          days.set(dated, list);
        }
      }
    }
    return days.get(date) ?? [];
  };
  const postingsOf = (block: SourceBlock) => {
    let lines = parsed.get(block);
    if (lines === undefined) {
      lines = transactionPostings(block, postingDecimals);
      parsed.set(block, lines);
    }
    return lines;
  };
  return (
    directive: Transaction,
  ): {
    file: string;
    line: number;
    written: Array<Written | undefined>;
  } | null => {
    const candidates = day(directive.date);
    const narration = directive.narration ?? "";
    for (const requireNarration of [true, false]) {
      for (const { file, block } of candidates) {
        if (claimed.has(block)) continue;
        if (requireNarration && (headerNarration(block) ?? "") !== narration) {
          continue;
        }
        const lines = postingsOf(block);
        if (lines === null) continue;
        const written = matchWrittenPostings(lines, directive.postings);
        if (written === null) continue;
        claimed.add(block);
        return { file, line: block.startLine + 1, written };
      }
    }
    return null;
  };
}

/**
 * One posting as a tolerance row, or null when it carries nothing stock
 * would infer from: stock skips a posting without usable units entirely,
 * cost and price shares included. The cost's present numbers (per and/or
 * total) widen its currency; each present price widens its own, at
 * `price` where stock's parser divided a total. A compound pair reads zero
 * where a side was omitted, and a zero side is not a number stock would
 * widen from — except that a numberless cost spec widens at the cap, as
 * stock starts each cost leg there.
 */
function toleranceRow(
  posting: Posting,
  price: string | undefined,
): ToleranceRow | null {
  const units = posting.units;
  const number = text(units?.number);
  if (units === undefined || units === null || number === undefined)
    return null;
  const prices =
    posting.price === undefined || posting.price === null
      ? []
      : [
          {
            number: price ?? text(posting.price.number) ?? "",
            currency: posting.price.currency,
          },
        ];
  const cost = posting.cost;
  const costNumbers =
    cost?.number === undefined
      ? []
      : cost.number.kind === "compound" ||
          cost.number.kind === "per_unit_from_total"
        ? [cost.number.per_unit, cost.number.total].filter(
            (side) => side !== "0",
          )
        : [cost.number.value];
  return {
    units: { number, currency: units.currency },
    cost:
      cost === undefined || cost === null || cost.currency === undefined
        ? null
        : { numbers: costNumbers, currency: cost.currency },
    prices,
  };
}

const rootOf = (account: string) => account.split(":")[0]!;

/**
 * The roots whose postings count as proceeds: the ledger's asset, liability,
 * equity and expense roots, as its entry point names them. Stock reads them
 * from the options map (`get_account_types`), so a ledger that renames them
 * is checked against its own names; one that wrote any `name_*` option, the
 * default included, was skipped entirely (w31-routine/439).
 */
function proceedRoots(source: string | undefined): Set<string> {
  const { assets, liabilities, equity, expenses } = deriveReportAccounts({
    source,
    operatingCurrencies: [],
  }).roots;
  return new Set([assets, liabilities, equity, expenses]);
}

/**
 * Beancount's `sellgains` (or `pedantic`): for a transaction whose every posting
 * at cost has a price, the priced value of the lots sold must match the other
 * postings to asset, liability, equity and expense accounts, within twice the
 * inferred tolerance. The engine does not run it, so a sale whose price
 * disagreed with its proceeds read as healthy where bean-check refuses it
 * (w21/846).
 *
 * The figures are stock's, read from the transaction's lines where the stream
 * loses them (w31-routine/207): a `@@` total's per-unit price as stock's parser
 * divides it, each product and sum held to 28 digits, and a tolerance
 * inferred only from the postings the ledger wrote. The engine's stream does
 * not mark an interpolated posting, so an elided gains leg such as
 * `-69.625 USD` widened USD to 0.001 and a sale 1E-26 off its proceeds read
 * clean where stock refuses it. A sale that takes a whole lot is weighed at
 * the lot's units, as stock books it (`booked`, w31-routine/231), and an elided leg
 * beside it at the number stock fills it with (w31-routine/232).
 */
export function sellGainsErrors(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  booked?: BookedUnits,
): BeancountError[] {
  const source = files[entryPoint];
  const runs = beancountPluginRuns(source, "sellgains");
  if (runs.length === 0) return [];
  const counted = proceedRoots(source);
  const defaults = scanInferredToleranceDefaults([source ?? ""]);
  const locate = saleLocator(files, entryPoint);
  const errors: BeancountError[] = [];
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const atCost = directive.postings.filter((posting) => posting.cost);
    if (atCost.length === 0 || !atCost.every((posting) => posting.price)) {
      continue;
    }
    const found = locate(directive);
    // Stock refuses it while booking, before any plugin sees it (w31-routine/203).
    if (isUnbookedDirective(directive)) continue;
    const written = found?.written ?? [];
    const price: Money = new Map();
    const proceeds: Money = new Map();
    const rows: ToleranceRow[] = [];
    let complete = true;
    const rebooked = booked?.get(directive);
    directive.postings.forEach((engine, position) => {
      // A sale that takes a whole lot carries the lot's units (w31-routine/231).
      const lotUnits = rebooked?.get(position);
      const posting =
        lotUnits === undefined ? engine : { ...engine, units: lotUnits };
      const units = text(posting.units?.number);
      const currency = posting.units?.currency;
      const stock = written[position];
      const streamPrice = text(posting.price?.number);
      const perUnit =
        stock?.price ??
        (streamPrice === undefined ? undefined : dec(streamPrice));
      if (!stock?.interpolated) {
        const row = toleranceRow(
          posting,
          perUnit === undefined ? undefined : numberText(perUnit),
        );
        if (row !== null) rows.push(row);
      }
      if (posting.cost) {
        if (units === undefined || perUnit === undefined || !posting.price) {
          complete = false;
          return;
        }
        addTo(price, posting.price.currency, mul(perUnit, negated(dec(units))));
      } else if (counted.has(rootOf(posting.account))) {
        if (units === undefined || !currency) {
          complete = false;
          return;
        }
        if (posting.price && perUnit !== undefined) {
          addTo(proceeds, posting.price.currency, mul(dec(units), perUnit));
        } else {
          addTo(proceeds, currency, dec(units));
        }
      }
    });
    // An elided amount needs the interpolation the stream does not carry.
    if (!complete) continue;
    // Stock's sellgains reads the same inferred tolerances as the balance
    // check — multiplier, cost shares and all — doubled, raised to a
    // currency's own default and falling back to `*`.
    const tolerances = inferPostingTolerances(
      rows,
      scanToleranceMultiplier([source ?? ""]),
      scanInferToleranceFromCost([source ?? ""]),
    );
    const left = new Map(proceeds);
    let invalid = false;
    for (const [currency, amount] of price) {
      const tolerance = resolvedTolerance(
        currency,
        tolerances.get(currency),
        defaults,
      ).times(2);
      const off = add(amount, negated(left.get(currency) ?? dec("0")));
      left.delete(currency);
      if (off.value.abs().isGreaterThan(tolerance)) {
        invalid = true;
        break;
      }
    }
    if (!invalid && left.size === 0) continue;
    const difference: Money = new Map(price);
    for (const [currency, amount] of proceeds) {
      addTo(difference, currency, negated(amount));
    }
    runs.forEach(() =>
      errors.push({
        message: `Invalid price vs. proceeds/gains: ${show(price)} vs. ${show(proceeds)}; difference: ${show(difference)}`,
        code: "PLUGIN",
        phase: "plugin",
        hint: null,
        file: found?.file ?? null,
        line: found?.line ?? null,
        column: found ? 1 : null,
        end_line: null,
        end_column: null,
        severity: "error",
      }),
    );
  }
  return errors;
}
