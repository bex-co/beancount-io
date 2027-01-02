import BigNumber from "bignumber.js";
import type { DirectiveJson } from "@rustledger/wasm";
import type { LedgerEntryInput } from "@/foundation/ledger-api-types/ledger-entry-input";
import {
  bookedCostPerUnit,
  deriveReportAccounts,
  getDirectiveSourceLocation,
  isUnbookedDirective,
  type LedgerSnapshot,
} from "@/foundation/rustledger";

/**
 * The order to write a day's trades in (w31-routine/798).
 *
 * Beancount books one day's entries in the order of their lines. A broker
 * lists the newest trade first, so a day trade came as its sale, then its
 * purchase, and was written that way: the sale opened a short at the cost it
 * named, the purchase covered it, and bean-check called that valid, while
 * `capital-gains` had no sale. A sale of a part left its purchase refused.
 *
 * So an entry that closes a lot goes below the entries of its file and day
 * that open it, unless the account holds the lot by then. `bea` orders the
 * rows it adds by the same rule (`adding.py`, `_same_day_purchases_first`).
 */

type TransactionInput = Extract<
  LedgerEntryInput,
  { type: "transaction" }
>["entry"];

/** An entry that a write adds, and where it goes as it was sent. */
export interface AddedEntry {
  input: LedgerEntryInput;
  file: string;
  /** How many lines of the file are above it. */
  startLine: number;
}

interface Lot {
  /** The account, the commodity and the cost per unit. */
  lot: string;
  units: BigNumber;
  label: string | undefined;
  acquired: string;
}

/**
 * Units at cost that move, in an entry to add or one the ledger has: what it
 * takes of a lot, or the lot it opens.
 */
interface Move extends Lot {
  /** The day of the lot, where the cost names one. */
  date: string | undefined;
}

/** A posting to add that moves units at cost. */
interface Leg extends Move {
  /**
   * How far it reads as one that closes a lot: 2 by what it says, 1 by what
   * its entry does, 0 not at all.
   */
  closing: 0 | 1 | 2;
  /** Whether its entry posts to income. */
  gains: boolean;
}

/** An entry that moves units at cost. */
interface Row extends AddedEntry {
  /** Its place in the request. */
  index: number;
  date: string;
  legs: Leg[];
}

const lotOf = (
  account: string,
  commodity: string,
  perUnit: BigNumber,
  currency: string,
) => [account, commodity, perUnit.toFixed(), currency].join("\u0000");

function legsOf(
  { date, postings }: TransactionInput,
  income: string | undefined,
): Leg[] {
  const gains = postings.some(
    ({ account }) => account.split(":", 1)[0] === income,
  );
  const atCost = postings.flatMap((posting) => {
    const { account, units, cost, price, totalPrice } = posting;
    if (!units || !cost) return [];
    const moved = new BigNumber(units.number);
    if (moved.isZero()) return [];
    const count = moved.abs();
    const perUnit = new BigNumber(cost.number);
    const fetched = price
      ? count.times(price.number)
      : totalPrice && new BigNumber(totalPrice.number);
    return {
      lot: lotOf(account, units.currency, perUnit, cost.currency),
      units: moved,
      date: cost.date,
      label: cost.label,
      acquired: cost.date ?? date,
      count,
      worth: count.times(perUnit),
      fetched,
    };
  });
  return atCost.map(({ count, worth, fetched, ...move }) => {
    const others = atCost.filter((other) => other.lot !== move.lot);
    let closing: Leg["closing"] = 0;
    if (fetched && !fetched.eq(worth)) {
      // What opens a lot costs what it is priced at.
      closing = gains ? 2 : 1;
    } else if (
      (move.units.isNegative() &&
        gains &&
        others.every((other) => !other.fetched)) ||
      // An exercise or an assignment: the contract goes for its shares.
      others.some((other) => other.count.gt(count) && other.worth.gt(worth))
    ) {
      closing = 1;
    }
    return { ...move, closing, gains };
  });
}

/** Whether `move` can take units of `from`, a lot or a posting that opens one. */
const takes = (move: Move, from: Lot): boolean =>
  move.lot === from.lot &&
  move.units.s !== from.units.s &&
  (move.date === undefined || move.date === from.acquired) &&
  (move.label === undefined || move.label === from.label);

/** What an entry of the ledger moves at cost, as it was booked. */
const movesOf = (entry: DirectiveJson): Move[] =>
  entry.type !== "transaction"
    ? []
    : entry.postings.flatMap((posting) => {
        const { account, units, cost } = posting;
        const perUnit = bookedCostPerUnit(posting);
        if (!perUnit || !units?.number || !units.currency) return [];
        return {
          lot: lotOf(account, units.currency, perUnit.number, perUnit.currency),
          units: new BigNumber(units.number),
          date: cost?.date ?? undefined,
          label: cost?.label ?? undefined,
          acquired: cost?.date ?? entry.date,
        };
      });

/**
 * The rows of a day that open what each of its postings closes. A sign does
 * not tell: `-1` opens a short that `+1` closes, and closes a lot that `+1`
 * opens. Of two opposite postings of a lot, the one that reads more as closing
 * it does. Where they read alike, the one that gives units up does, unless
 * another closes it, or income makes it as likely a short that expired; no
 * short expires for more units than were sold.
 */
function openersOf(day: readonly Row[]): Map<Leg, Row[]> {
  const closes = (leg: Leg, other: Leg, covered: boolean): boolean =>
    takes(leg, other) &&
    (leg.closing > other.closing ||
      (leg.closing === other.closing &&
        leg.units.isNegative() &&
        !covered &&
        ((!leg.gains && !other.gains) ||
          other.units.abs().gt(leg.units.abs()))));
  const legs = Map.groupBy(
    day.flatMap((row) => row.legs.map((leg) => ({ row, leg }))),
    ({ leg }) => leg.lot,
  );
  return new Map(
    [...legs.values()].flatMap((alike) =>
      alike.map(({ row, leg }) => {
        const others = alike.filter((other) => other.row !== row);
        const covered = others.some(
          ({ leg: other }) => takes(other, leg) && other.closing > leg.closing,
        );
        const openers = others.filter(({ leg: other }) =>
          closes(leg, other, covered),
        );
        return [leg, openers.map((opener) => opener.row)];
      }),
    ),
  );
}

/** The lots that the added entries trade, as the day goes on. */
class Lots {
  private readonly held = new Map<string, Lot[]>();

  move(move: Move): void {
    let { units } = move;
    const lots: Lot[] = [];
    for (const lot of this.held.get(move.lot) ?? []) {
      if (units.isZero() || !takes(move, lot)) {
        lots.push(lot);
        continue;
      }
      const left = lot.units.plus(units);
      // What is left of the two has the sign of the larger one.
      const taken = left.s === units.s || left.isZero();
      if (!taken) lots.push({ ...lot, units: left });
      units = taken ? left : new BigNumber(0);
    }
    if (!units.isZero()) lots.push({ ...move, units });
    this.held.set(move.lot, lots);
  }

  /** Whether the lots that `leg` can take have the units of `row` for it. */
  cover(leg: Leg, { legs }: Row): boolean {
    const sum = (lots: readonly Lot[]) =>
      lots.reduce((total, { units }) => total.plus(units), new BigNumber(0));
    const needed = sum(
      legs.filter(
        ({ lot, units }) => lot === leg.lot && units.s === leg.units.s,
      ),
    );
    const held = sum(
      (this.held.get(leg.lot) ?? []).filter((lot) => takes(leg, lot)),
    );
    return held.abs().gte(needed.abs());
  }
}

/** The rows of `added` that move units at cost, by the file and date they share. */
function daysOf(added: readonly AddedEntry[], income?: string): Row[][] {
  const rows = added.flatMap((entry, index) => {
    if (entry.input.type !== "transaction") return [];
    const legs = legsOf(entry.input.entry, income);
    const { date } = entry.input.entry;
    return legs.length > 0 ? { ...entry, index, date, legs } : [];
  });
  return [
    ...Map.groupBy(rows, ({ file, date }) => `${date}\u0000${file}`).values(),
  ];
}

/** Whether `added` takes units of a lot and brings some in on one day. */
export const tradesWithinADay = (added: readonly AddedEntry[]): boolean =>
  daysOf(added).some((day) => {
    const moved = new Map<string, number | null>();
    return day.some(({ legs }) =>
      legs.some(({ lot, units }) => {
        const sign = moved.get(lot);
        moved.set(lot, units.s);
        return sign !== undefined && sign !== units.s;
      }),
    );
  });

/** `day`, each row below its `openers` whose lots `lots` do not hold. */
function arranged(
  day: readonly Row[],
  openers: ReadonlyMap<Leg, readonly Row[]>,
  lots: Lots,
): Row[] {
  const left = new Set(day);
  const waits = (row: Row) =>
    row.legs.some(
      (leg) =>
        openers.get(leg)!.some((opener) => left.has(opener)) &&
        !lots.cover(leg, row),
    );
  const order: Row[] = [];
  while (left.size > 0) {
    // Where each waits for another, none has a better place than its own.
    const next = [...left].find((row) => !waits(row)) ?? [...left][0]!;
    left.delete(next);
    next.legs.forEach((leg) => lots.move(leg));
    order.push(next);
  }
  return order;
}

/**
 * `added` in the order to write them, each by its place in the request, or
 * undefined where the order sent stands. An entry only trades places with
 * others of its file and day that move units at cost. `source` is the entry
 * point, and `load` reads the ledger without the write, which only a day that
 * may change needs.
 *
 * An account that holds the lot before keeps its sale above the purchase that
 * buys it back, and a short keeps its sale above its cover.
 */
export async function inTradingOrder(
  added: readonly AddedEntry[],
  source: string | undefined,
  load: () => Promise<Pick<LedgerSnapshot, "directives">>,
): Promise<number[] | undefined> {
  const { roots } = deriveReportAccounts({ source, operatingCurrencies: [] });
  const days = daysOf(added, roots.income).map((rows) => ({
    rows,
    openers: openersOf(rows),
  }));
  const isAboveItsOpener = days.some(({ rows, openers }) =>
    rows.some(({ legs, index }) =>
      legs.some((leg) =>
        openers.get(leg)!.some((opener) => opener.index > index),
      ),
    ),
  );
  if (!isAboveItsOpener) return undefined;

  const traded = new Set(
    days.flatMap(({ rows }) =>
      rows.flatMap(({ legs }) => legs.map(({ lot }) => lot)),
    ),
  );
  const booked = (await load()).directives.filter(
    (entry) => entry.type === "transaction" && !isUnbookedDirective(entry),
  );
  const order = added.map((_, index) => index);
  const lots = new Lots();
  let next = 0;
  days.sort(({ rows: [a] }, { rows: [b] }) =>
    a!.date === b!.date
      ? a!.startLine - b!.startLine
      : a!.date < b!.date
        ? -1
        : 1,
  );
  for (const { rows, openers } of days) {
    const { date, startLine } = rows[0]!;
    for (; next < booked.length; next += 1) {
      const entry = booked[next]!;
      // One day's entries book by line, whichever file has them.
      const line = getDirectiveSourceLocation(entry)?.lineno ?? 0;
      if (entry.date > date || (entry.date === date && line > startLine)) break;
      movesOf(entry).forEach((move) => {
        if (traded.has(move.lot)) lots.move(move);
      });
    }
    arranged(rows, openers, lots).forEach(({ index }, at) => {
      order[rows[at]!.index] = index;
    });
  }
  return order.some((index, at) => index !== at) ? order : undefined;
}
