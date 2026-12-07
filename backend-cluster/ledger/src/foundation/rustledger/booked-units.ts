import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { defaultBookingMethod } from "./average-booking";
import { unbookedTransactions } from "./book-errors";
import { writtenScale } from "./decimal-context";
import { isUnbookedDirective } from "./plugins/provenance";
import { type Decimal, fitted } from "./posting-syntax-errors";

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];
export type Units = NonNullable<Posting["units"]>;

/**
 * Each transaction's postings whose units stock books otherwise than the
 * engine, by index (see {@link stockBookedUnits}).
 */
export type BookedUnits = ReadonlyMap<
  DirectiveJson,
  ReadonlyMap<number, Units>
>;

/** A plain decimal, as the engine prints a number. */
const PLAIN = /^[+-]?\d+(?:\.\d*)?$/u;

/** A plain decimal as Python's `Decimal` holds it: `"6.0"` is 60e-1. */
const decimalOf = (text: string): Decimal => ({
  value: new BigNumber(text),
  exponent: -writtenScale(text),
});

/**
 * A lot's units: the engine's text as bought, until a sale or another
 * purchase sums it, so a ledger of purchases reads no number.
 */
type Held = string | Decimal;

const heldDecimal = (held: Held): Decimal =>
  typeof held === "string" ? decimalOf(held) : held;

/**
 * A lot as stock's inventory keys it: its account, what it holds and its
 * cost, date and label, the per-unit cost by value (`465.0` is `465`).
 */
export const lotKey = (posting: Posting, perUnit: string): string =>
  [
    posting.account,
    posting.units?.currency,
    posting.cost?.currency,
    perUnit.includes(".") ? perUnit.replace(/\.?0+$/u, "") : perUnit,
    posting.cost?.date ?? "",
    posting.cost?.label ?? "",
  ].join("\u0000");

/** `Inventory.add_position`: `units` join the lot, which goes when it nets to zero. */
function addTo(
  lots: Map<string, Held>,
  key: string,
  units: Held,
  lot: Held | undefined = lots.get(key),
): void {
  if (lot === undefined) {
    lots.set(key, units);
    return;
  }
  const [left, right] = [heldDecimal(lot), heldDecimal(units)];
  const sum = fitted(
    left.value.plus(right.value),
    Math.min(left.exponent, right.exponent),
  );
  if (sum.value.isZero()) lots.delete(key);
  else lots.set(key, sum);
}

/**
 * A lot a sale took, as stock's inventory held it (w31-routine/333): what
 * {@link withStockBookedLots} needs to list a sale's lots in stock's order.
 */
export interface TakenLot {
  /** The posting's index in its transaction. */
  index: number;
  /** The account and commodity, which the lots of one sale share. */
  holding: string;
  /**
   * When the account took the lot. Stock's inventory is a `dict`, so it
   * lists an account's lots in this order, and a lot that runs out and is
   * taken again goes to the end.
   */
  taken: number;
  date: string;
  perUnit: BigNumber;
  /** The account's booking method, as stock applies it. */
  method: string;
}

/** What {@link stockBookedLots} finds. */
export interface StockBookedLots {
  /** The units stock books otherwise than the engine. */
  units: BookedUnits;
  /** Each transaction that takes two lots or more, in posting order. */
  taken: ReadonlyMap<DirectiveJson, readonly TakenLot[]>;
}

/**
 * The units stock books each sale at, where they differ from the engine's
 * (w31-routine/231). Stock's booking hands a reduction `min(abs(lot), abs(units))`
 * of a lot (`booking_method.py`, STRICT and FIFO, LIFO, HIFO alike), and
 * Python's `min` returns the first of two equal `Decimal`s, so a sale that
 * takes a whole lot carries the lot's exponent: `-6 QAY {}` from a `6.0`
 * lot books `-6.0`, and `-6.0 QAY {}` from a `6` lot books `-6`. A
 * `Decimal` sum keeps the smaller exponent, so a lot bought `6` and topped
 * up `0.50`, or `6.0` with `-2` sold, holds `6.50` or `4.0`. The engine keeps
 * the written units, and `infer_tolerances` reads that exponent: it decides
 * whether, and by how much, the sale widens its cost and price currencies.
 *
 * This follows each account's lots through `directives` in stream order, by
 * the engine's booked cost, as stock's inventory keys them (a lot that runs
 * out is gone), and returns the transactions with a posting whose booked
 * units differ. A transaction refused while booking (a `BOOK` error, or one
 * marked not booked) books nothing, and an account booked `NONE` reduces no
 * lot. Within a transaction a sale sees the sales before it and no
 * purchase, as `book_reductions` does. Remove it when the engine books a
 * whole lot at its units; `scripts/verify-rustledger.ts` shows when.
 */
export function stockBookedUnits(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BookedUnits {
  return stockBookedLots(directives, errors, files, entryPoint).units;
}

/**
 * {@link stockBookedUnits}, with the lots each sale that takes two or more
 * took: when its account took each, and its date and cost (w31-routine/333).
 */
export function stockBookedLots(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): StockBookedLots {
  let fallback: string | undefined;
  const byDefault = () =>
    (fallback ??= defaultBookingMethod(files, entryPoint) ?? "STRICT");
  const methods = new Map<string, string>();
  let refused: Set<DirectiveJson> | undefined;
  const held = new Map<string, Held>();
  /** When the account took each lot it holds. */
  const takenAt = new Map<string, number>();
  let next = 0;
  const found = new Map<DirectiveJson, Map<number, Units>>();
  const taken = new Map<DirectiveJson, TakenLot[]>();
  const add = (key: string, units: Held, lot?: Held) => {
    addTo(held, key, units, lot);
    if (!held.has(key)) takenAt.delete(key);
    else if (!takenAt.has(key)) takenAt.set(key, (next += 1));
  };
  for (const directive of directives) {
    if (directive.type === "open") {
      methods.set(directive.account, directive.booking ?? byDefault());
      continue;
    }
    if (
      directive.type !== "transaction" ||
      !directive.postings.some(({ cost }) => cost !== undefined) ||
      isUnbookedDirective(directive) ||
      (refused ??= new Set(unbookedTransactions(errors, directives))).has(
        directive,
      )
    ) {
      continue;
    }
    const bought: Array<[string, string]> = [];
    const lots: TakenLot[] = [];
    for (const [index, posting] of directive.postings.entries()) {
      const { cost, units } = posting;
      const perUnit =
        cost?.number?.kind === "per_unit"
          ? cost.number.value
          : cost?.number?.kind === "per_unit_from_total"
            ? cost.number.per_unit
            : undefined;
      const method = methods.get(posting.account) ?? byDefault();
      // Zero units at cost are refused (w31-routine/140).
      if (
        perUnit === undefined ||
        cost?.currency === undefined ||
        units === undefined ||
        method === "NONE" ||
        !PLAIN.test(units.number) ||
        !/[1-9]/u.test(units.number)
      ) {
        continue;
      }
      const key = lotKey(posting, perUnit);
      const stored = held.get(key);
      const lot = stored === undefined ? undefined : heldDecimal(stored);
      if (
        lot === undefined ||
        lot.value.isNegative() === units.number.startsWith("-")
      ) {
        bought.push([key, units.number]);
        continue;
      }
      lots.push({
        index,
        holding: `${posting.account}\u0000${units.currency}`,
        taken: takenAt.get(key)!,
        date: cost.date ?? "",
        perUnit: new BigNumber(perUnit),
        method,
      });
      const number = decimalOf(units.number);
      const reduced = lot.value.abs().isEqualTo(number.value.abs())
        ? { value: lot.value.negated(), exponent: lot.exponent }
        : number;
      if (reduced.exponent !== number.exponent) {
        let booked = found.get(directive);
        if (booked === undefined) found.set(directive, (booked = new Map()));
        booked.set(index, {
          number: reduced.value.toFixed(Math.max(0, -reduced.exponent)),
          currency: units.currency,
        });
      }
      add(key, reduced, lot);
    }
    for (const [key, number] of bought) add(key, number);
    if (lots.length > 1) taken.set(directive, lots);
  }
  return { units: found, taken };
}
