import BigNumber from "bignumber.js";
import { decimal } from "./python-decimal";
import type {
  JournalPostingPublic,
  JournalTransactionPublic,
} from "@/foundation/fava";

/**
 * Which sale an entry takes back when it puts units back into their lot, as
 * `cli/src/bea_engine/undone_sales.py` decides it for `bea report
 * capital-gains` (w1/733).
 *
 * An update changes no price, amount or lot, so a sale recorded wrong is
 * undone and recorded again. The undoing entry puts the units back into the
 * lot they left, which runs the same way as a purchase does, and the report
 * read it as one: the undone sale stayed beside the right one, and the
 * year's gain no longer tied to the books.
 *
 * What the entry itself says tells the two apart. It has to name a lot the
 * account sold units of (commodity, cost, date and label), dated no later,
 * and give the sale back:
 *
 * - It takes the gain back: an income account is posted to the way its price
 *   says, or an expense account that took the loss is credited. An account
 *   the sale posted to counts as it is; another one counts beside a cash leg.
 * - A sale at cost has no gain to take back. Then the entry has to be at the
 *   sale's price and take the cash from an account the sale paid it into.
 * - On the lot's own date a purchase opens the very same lot, so there the
 *   entry has to give back both the gain and the cash, to the accounts of
 *   that sale.
 *
 * A purchase pays the lot's cost and gives no gain back. A transfer, a split
 * or a return of capital gives up the same commodity in the same entry, and
 * a lot carried through equity posts to no account of the sale. A cover of a
 * short is undone the same way, with every sign turned round.
 */

/** Which way an entry posts to each account outside the lots, by {@link legKey}. */
type Sides = ReadonlyMap<string, number>;

/** Units a posting sold out of a lot, or covered a short with, and how long that lot was held. */
export type Sale = {
  entry: JournalTransactionPublic;
  posting: JournalPostingPublic;
  /** What no entry has taken back yet: the units sold, to begin with. */
  left: BigNumber;
  quantity: BigNumber;
  acquired: string | null;
  label: string | null;
  heldDays: number | null;
  longHeld: boolean | null;
};

/** A posting that puts units into a lot, which may take a sale back. */
export type Return = {
  entry: JournalTransactionPublic;
  posting: JournalPostingPublic;
  /** What the lot held before it. */
  held: BigNumber;
  /** Its entry's place and its own, in the ledger's order. */
  place: [number, number];
  /** The units that took a sale back so far. */
  taken: BigNumber;
};

/** Units of one sale that a posting takes back; `start` is how many of the posting's came before them. */
export type Taken = { sale: Sale; start: BigNumber; quantity: BigNumber };

/** How far two prices, or a gain and none, may be apart: a `@@` total over its units keeps 28 digits. */
const RESIDUE = "1e-12";

const ZERO = new BigNumber(0);

/** 1 for a debit, -1 for a credit, 0 for nothing. */
function side(number: BigNumber): number {
  if (number.isZero()) return 0;
  return number.gt(0) ? 1 : -1;
}

/** A lot posting's price in its cost's currency, or null. */
export function lotPrice(posting: JournalPostingPublic): BigNumber | null {
  const { price, cost } = posting;
  if (!price || !cost || price.currency !== cost.currency) return null;
  return decimal(price.number);
}

/** The key of one account and currency; {@link rootOf} reads its account's root. */
function legKey(posting: JournalPostingPublic): string {
  return `${posting.account} ${posting.units.currency}`;
}

function rootOf(leg: string): string {
  return leg.split(/[: ]/u, 1)[0]!;
}

function sidesOf(entry: JournalTransactionPublic): Sides {
  const sums = new Map<string, BigNumber>();
  for (const posting of entry.postings) {
    const units = decimal(posting.units.number);
    if (posting.cost || units === null) continue;
    const key = legKey(posting);
    sums.set(key, (sums.get(key) ?? ZERO).plus(units));
  }
  const sides = new Map<string, number>();
  for (const [leg, sum] of sums) {
    if (!sum.isZero()) sides.set(leg, side(sum));
  }
  return sides;
}

/** What an entry's prices say it posts to take gains and losses back: above 0 for a gain. */
function gainOf({ entry, posting }: Return): BigNumber {
  let total = ZERO;
  let scale = ZERO;
  for (const leg of entry.postings) {
    const units = decimal(leg.units.number);
    const cost = decimal(leg.cost?.number);
    const price = lotPrice(leg);
    if (units === null || cost === null || price === null) continue;
    if (leg.cost!.currency !== posting.cost!.currency) continue;
    total = total.plus(units.times(price.minus(cost)));
    scale = scale.plus(units.abs().times(price.abs().plus(cost.abs())));
  }
  return total.abs().gt(scale.times(RESIDUE)) ? total : ZERO;
}

/** Whether an amount is too small for the entry to post, at the finest places its own are written with. */
function isDust({ entry, posting }: Return, amount: BigNumber): boolean {
  const places = entry.postings
    .filter((leg) => !leg.cost && leg.units.currency === posting.cost!.currency)
    .map((leg) => leg.units.number.split(".")[1]?.length ?? 0);
  return (
    amount.isZero() ||
    amount.abs().lt(new BigNumber(1).shiftedBy(-Math.max(0, ...places)))
  );
}

/** How far two prices are apart: 0 when only by the digits a `@@` total lost over its units. */
function apart(one: BigNumber | null, other: BigNumber | null): BigNumber {
  if (one === null || other === null) return new BigNumber(Infinity);
  const difference = one.minus(other).abs();
  return difference.gt(other.abs().times(RESIDUE)) ? difference : ZERO;
}

/** What each lot sold and has not got back, followed through the ledger in its order. */
export class SoldLots {
  private readonly money: ReadonlySet<string>;
  private readonly income: string;
  private readonly expenses: string;
  private readonly sales = new Map<string, Sale[]>();
  /**
   * A day's entries load by line, whatever file each is in, so one that
   * undoes a sale may come before it.
   */
  private readonly waiting = new Map<string, Return[]>();
  private readonly sides = new WeakMap<JournalTransactionPublic, Sides>();
  private day: string | null = null;

  /**
   * `roots` names the ledger's roots, assets first and expenses last;
   * `lotKey` is a posting's lot: its commodity and its cost, with the date
   * and the label.
   */
  constructor(
    roots: readonly string[],
    private readonly lotKey: (posting: JournalPostingPublic) => string,
  ) {
    const [assets, liabilities, , income, expenses] = roots;
    this.money = new Set([assets ?? "Assets", liabilities ?? "Liabilities"]);
    this.income = income ?? "Income";
    this.expenses = expenses ?? "Expenses";
  }

  /** Whether an entry that gives up a lot may book a gain: to income, or a loss or a fee to expenses. */
  booksGain(entry: JournalTransactionPublic): boolean {
    return [...this.sidesOf(entry)].some(
      ([leg, way]) =>
        rootOf(leg) === this.income ||
        (rootOf(leg) === this.expenses && way > 0),
    );
  }

  /** Record a sale under each key that names its lot; answers what entries of its day before it take back. */
  sold(sale: Sale, keys: readonly string[]): [Return, Taken][] {
    this.turnTo(sale.entry.date);
    const taken: [Return, Taken][] = [];
    for (const key of new Set(keys)) {
      listAt(this.sales, key).push(sale);
      for (const back of this.waiting.get(key) ?? []) {
        // Units the lot did not hold before the entry are the ones sold, so it is their purchase.
        const held = back.held.abs().gte(sale.quantity);
        if (leftOf(back).isZero() || sale.left.isZero() || !held) continue;
        if (this.undoes(back, sale)) taken.push([back, take(back, sale)]);
      }
    }
    return taken;
  }

  /**
   * The sales a posting takes back, up to its units; none for a purchase or
   * a transfer. The sale nearest to the entry's price comes first, among
   * those one whose every account it posts back to, then one of as many
   * units, then the latest: a mistake is found soon after it is made.
   */
  takeBack(back: Return, key: string): Taken[] {
    this.turnTo(back.entry.date);
    const found = (this.sales.get(key) ?? []).filter(
      (sale) => !sale.left.isZero() && this.undoes(back, sale),
    );
    const taken: Taken[] = [];
    while (found.length > 0 && !leftOf(back).isZero()) {
      let nearest = 0;
      for (let at = 1; at < found.length; at += 1) {
        // The later of two alike.
        if (!this.isNearer(back, found[nearest]!, found[at]!)) nearest = at;
      }
      taken.push(take(back, found.splice(nearest, 1)[0]!));
    }
    const units = decimal(back.posting.units.number)!;
    if (!leftOf(back).isZero() && side(back.held) === side(units)) {
      listAt(this.waiting, key).push(back);
    }
    return taken;
  }

  private turnTo(day: string): void {
    if (day === this.day) return;
    this.day = day;
    this.waiting.clear();
  }

  private sidesOf(entry: JournalTransactionPublic): Sides {
    const known = this.sides.get(entry) ?? sidesOf(entry);
    this.sides.set(entry, known);
    return known;
  }

  /** Whether `sale` turned round is nearer to the entry than `other`: by price, by accounts, then by units. */
  private isNearer(back: Return, sale: Sale, other: Sale): boolean {
    const price = lotPrice(back.posting);
    if (price !== null) {
      const one = apart(price, lotPrice(sale.posting));
      const two = apart(price, lotPrice(other.posting));
      if (!one.eq(two)) return one.lt(two);
    }
    const mirrors = (of: Sale) => {
      const sides = this.sidesOf(of.entry);
      return [...this.sidesOf(back.entry)].every(
        ([leg, way]) => sides.get(leg) === -way,
      );
    };
    if (mirrors(sale) !== mirrors(other)) return mirrors(sale);
    const left = leftOf(back);
    return sale.left.eq(left) && !other.left.eq(left);
  }

  /** Whether a posting gives back what `sale` posted, by the rule at the top of this module. */
  private undoes(back: Return, sale: Sale): boolean {
    const { entry, posting } = back;
    const price = lotPrice(posting);
    const quote = lotPrice(sale.posting);
    const units = decimal(posting.units.number)!;
    const cost = decimal(posting.cost!.number)!;
    const soldUnits = decimal(sale.posting.units.number)!;
    if (side(units) !== -side(soldUnits) || sale.entry === entry) return false;
    if ((posting.price && price === null) || this.isCarried(back)) return false;
    // What the entry posts to take the gain back; null where neither posting has a price to tell.
    let gain: BigNumber | null = null;
    if (price !== null) gain = gainOf(back);
    else if (quote !== null) gain = units.times(quote.minus(cost));
    const lotDate = posting.cost!.date;
    const ownDay = lotDate === "" || lotDate === entry.date;
    const backSides = this.sidesOf(entry);
    const saleSides = this.sidesOf(sale.entry);
    const money = [...backSides.keys()].filter((leg) => this.isMoney(leg));
    for (const [leg, way] of backSides) {
      if (this.isMoney(leg)) continue;
      const mirrored = saleSides.get(leg) === -way;
      const income = rootOf(leg) === this.income;
      const agrees = gain !== null && way === side(gain);
      if (!agrees && (price !== null || !mirrored)) continue;
      const itsOwn = mirrored || (income && saleSides.has(leg));
      if (ownDay) {
        const pays = [...saleSides.keys()].some((paid) => this.isMoney(paid));
        if (itsOwn && (!pays || money.some((paid) => saleSides.has(paid)))) {
          return true;
        }
      } else if (
        itsOwn ||
        (money.length > 0 &&
          (income || (rootOf(leg) === this.expenses && way < 0)))
      ) {
        return true;
      }
    }
    // At cost, to the last place of the amounts: the cash back at the sale's price.
    if (ownDay || gain === null || !isDust(back, gain)) return false;
    if (!money.some((leg) => saleSides.get(leg) === -backSides.get(leg)!)) {
      return false;
    }
    if (price === null) return true;
    return quote !== null && isDust(back, units.times(price.minus(quote)));
  }

  private isMoney(leg: string): boolean {
    return this.money.has(rootOf(leg));
  }

  /**
   * Whether the entry only moves the units it puts into the lot. A transfer
   * gives the same lot up in another account, priced or not. A split, a
   * return of capital and any other move give the commodity up at no price,
   * where a sale corrected in one entry gives it up at one.
   */
  private isCarried({ entry, posting }: Return): boolean {
    const units = decimal(posting.units.number)!;
    return entry.postings.some((leg) => {
      const number = decimal(leg.units.number);
      if (number === null || side(number) !== -side(units)) return false;
      if (leg.units.currency !== posting.units.currency) return false;
      const sameLot =
        decimal(leg.cost?.number) !== null &&
        this.lotKey(leg) === this.lotKey(posting);
      return (
        (sameLot && leg.account !== posting.account) ||
        (!leg.price && !posting.price)
      );
    });
  }
}

/** The units of a posting that have taken no sale back. */
function leftOf(back: Return): BigNumber {
  return decimal(back.posting.units.number)!.abs().minus(back.taken);
}

function take(back: Return, sale: Sale): Taken {
  const quantity = BigNumber.min(leftOf(back), sale.left);
  const start = back.taken;
  back.taken = start.plus(quantity);
  sale.left = sale.left.minus(quantity);
  return { sale, start, quantity };
}

function listAt<T>(lists: Map<string, T[]>, key: string): T[] {
  let list = lists.get(key);
  if (list === undefined) {
    list = [];
    lists.set(key, list);
  }
  return list;
}
