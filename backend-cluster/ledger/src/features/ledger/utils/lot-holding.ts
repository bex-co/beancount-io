import BigNumber from "bignumber.js";
import { bookedCostPerUnit } from "@/foundation/rustledger";
import type { Leg, Transaction } from "./lot-legs";

/** What an account holds of a commodity, for the checks of `unnamed-lots.ts`. */

export interface Lot {
  units: BigNumber;
  perUnit: BigNumber;
  /** The decimals that the cost per unit is written with. */
  scale: number;
  /** The currency of its cost. */
  currency: string;
  date: string;
  label: string | undefined;
  /** The cost that names it: `100 USD, 2026-08-03`. */
  cost: string;
}

/** A posting that later ones of its account do not book beside. */
export interface Opener {
  entry: Transaction;
  leg: Leg;
  /** What it should have been, where that is known. */
  forms: string[];
}

/** One commodity in one account, as the entries go on. */
export class Holding {
  /**
   * The lots, by cost. A reported posting takes its lots too, as if it had
   * been sent as its error says, so the next one is told what is left.
   */
  lots = new Map<string, Lot>();
  /** The units held at cost, without those the account is short of. */
  long = new BigNumber(0);
  /** The costs of the lots that the account is short of. */
  #short = new Set<string>();
  /** The sign of the lots when a posting was reported: it may take them all. */
  reported = 0;
  /** The units with no cost, without those of the postings reported. */
  loose = new BigNumber(0);
  /** The units with no cost as they are booked. */
  booked = new BigNumber(0);
  /** The posting that took the units with no cost off zero. */
  opener: Opener | undefined;
  /** The short lots, by cost, that a sale of a lot held elsewhere left. */
  mistaken = new Set<string>();
  /** The last sale of such a lot. */
  mistake: Opener | undefined;
  /** The costs of the short lots that were covered. */
  covered = new Set<string>();
  /** Whether booking refused an entry that names the commodity here. */
  isUnread = false;

  /** 1 when the lots are held, -1 when the account is short of them, else 0. */
  get side(): number {
    for (const { units } of this.lots.values()) return units.s ?? 0;
    return this.reported;
  }

  /** Whether the account is short of the commodity, and by no mistake. */
  get isShort(): boolean {
    return (
      this.booked.lt(0) ||
      [...this.#short].some((key) => !this.mistaken.has(key))
    );
  }

  /** The same lots, to take from without changing these. */
  copy(): Holding {
    const copy = new Holding();
    for (const [key, lot] of this.lots) copy.add(key, lot);
    return copy;
  }

  add(key: string, lot: Lot): void {
    const held = this.lots.get(key);
    const units = held ? held.units.plus(lot.units) : lot.units;
    if (held?.units.gt(0)) this.long = this.long.minus(held.units);
    this.#short.delete(key);
    // A sign changes only where a reported posting was given the same lot.
    if (units.isZero() || (held && held.units.s !== units.s)) {
      this.lots.delete(key);
      this.mistaken.delete(key);
      return;
    }
    this.lots.set(key, { ...lot, units });
    if (units.gt(0)) this.long = this.long.plus(units);
    else this.#short.add(key);
  }

  /**
   * Take `units` from the lots that `mayTake` allows, in the order `method`
   * does: each part and its lot.
   */
  take(
    units: BigNumber,
    method: string,
    mayTake: (lot: Lot) => boolean,
  ): Lot[] {
    const inOrder = [...this.lots].sort(([, a], [, b]) => {
      if (method === "HIFO") return b.perUnit.comparedTo(a.perUnit) ?? 0;
      const older = a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
      return method === "LIFO" ? -older : older;
    });
    const taken: Lot[] = [];
    let left = units;
    for (const [key, lot] of inOrder) {
      if (!mayTake(lot)) continue;
      if (left.isZero()) break;
      const part = left.abs().lt(lot.units.abs()) ? left : lot.units.negated();
      taken.push({ ...lot, units: part });
      this.add(key, { ...lot, units: part });
      left = left.minus(part);
    }
    return taken;
  }
}

export const keyOf = ({
  account,
  currency,
}: Pick<Leg, "account" | "currency">) => `${account}\u0000${currency}`;

/** A cost as text, with the date and the label it names. */
export const costText = ({
  perUnit,
  currency,
  date,
  label,
}: Pick<Lot, "perUnit" | "currency"> & {
  date?: string;
  label?: string;
}): string =>
  [
    `${perUnit.toFixed()} ${currency}`,
    ...(date ? [date] : []),
    ...(label ? [JSON.stringify(label)] : []),
  ].join(", ");

/** The lot that a posting is booked at; null for one with no cost. */
export function lotOf({ posting, units }: Leg): Lot | null {
  const booked = bookedCostPerUnit(posting);
  if (booked === null) return null;
  const { date, label } = posting.cost!;
  const { number: perUnit, currency, scale } = booked;
  const cost = costText({ perUnit, currency, date, label });
  return { units, perUnit, scale, currency, date: date ?? "", label, cost };
}
