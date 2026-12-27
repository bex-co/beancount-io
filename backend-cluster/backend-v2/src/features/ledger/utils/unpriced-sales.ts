import BigNumber from "bignumber.js";
import { decimal } from "./python-decimal";
import { lotPrice } from "./undone-sales";
import type {
  JournalPostingPublic,
  JournalTransactionPublic,
} from "@/foundation/fava";

/**
 * Whether a lot reduction written without a price sold anything, as
 * `cli/src/bea_engine/unpriced_sales.py` decides it for `bea report
 * capital-gains`.
 *
 * The report counts a sale by its price. A reduction without one is either a
 * move that carries its basis along, which the report does not mention, or it
 * may have booked a gain that the totals leave out, and then the report names
 * it (w1/308). Two kinds of entry carry a basis along:
 *
 * - The commodity comes back in: a split, a transfer, a return of capital.
 * - Every posting is a lot held at cost: a ticker change, a stock-for-stock
 *   merger (w1/634, the CLI's w1/633). Cost currencies are not compared: lots
 *   alone balance per cost currency anyway.
 *
 * The commodity also comes back in where a gain is booked (w1/763): units
 * sold and bought back, a split with cash for half a share, one lot of a
 * transfer sold on the way. So the first kind is asked where the cost of the
 * lots went. Lots that come back at the cost they left at are carried,
 * whatever else the entry books. For the rest:
 *
 * - Sold and bought back: income, or a loss an expense, takes at least half of
 *   what selling the units at the cost they come back at realizes. Half, since
 *   the sale may be at another price than the purchase, or net of a fee.
 * - Sold in part: some of the cost stays behind, fewer units come back than
 *   the entry's own ratio gives, and income or an expense is posted.
 * - A distribution above the cost: the lot comes back at no cost, and income
 *   takes what was paid beyond it.
 *
 * An income or an expense posting alone says nothing. A dividend beside a
 * transfer, a split or a return of capital, reinvested or paid out, is not
 * taken out of the lots, and neither is a fee or a tax. Cash and equity that
 * take the whole difference realize nothing.
 */

/** How the units of a reduction without a price left. */
type Unpriced = "sold" | "bought_back" | "in_part" | "distribution";

/** The most steps a split's ratio has, `3:2` having 2: past them, whole shares were cut from a finer one. */
const STEPS = 50;

const ZERO = new BigNumber(0);
const CENT = new BigNumber("0.01");

/** Guard places for the quotients that only a threshold reads. */
const Division = BigNumber.clone({ DECIMAL_PLACES: 60 });

/** Units an entry gives up or takes in, at their cost per unit, both without a sign. */
type Leg = {
  units: BigNumber;
  cost: BigNumber;
  /** The lot's date, null without one, and its label. */
  date: string | null;
  label: string | null;
  /** How far rounding may put the units, and the cost per unit. */
  unitsOff: BigNumber;
  costOff: BigNumber;
  /** The units that nothing at the same cost makes up for. */
  left: BigNumber;
};

function sum(numbers: Iterable<BigNumber>): BigNumber {
  let total = ZERO;
  for (const number of numbers) total = total.plus(number);
  return total;
}

const unitsOf = (legs: readonly Leg[]) => sum(legs.map((leg) => leg.left));
const costOf = (legs: readonly Leg[]) =>
  sum(legs.map((leg) => leg.left.times(leg.cost)));
const lotOf = (leg: Leg) => JSON.stringify([leg.date, leg.label]);

/** The last digit a number is written with, at most 1: `0.01` for `33.30`. */
function digitOf(number: string): BigNumber {
  const [mantissa, exponent] = number.toLowerCase().split("e");
  const places =
    (mantissa!.split(".")[1]?.length ?? 0) - Number(exponent ?? "0");
  return new BigNumber(1).shiftedBy(-Math.max(places, 0));
}

/**
 * Whether the units that come back are a plain ratio of those that left only
 * once rounded; null for no ratio.
 */
function isRounded(out: readonly Leg[], back: readonly Leg[]): boolean | null {
  const left = unitsOf(out);
  const came = unitsOf(back);
  const off = sum(back.map((leg) => leg.unitsOff));
  const nearest = (one: BigNumber, other: BigNumber) =>
    one.div(other).integerValue(BigNumber.ROUND_HALF_EVEN);
  for (let step = 1; step <= STEPS; step += 1) {
    const over = nearest(left.times(step), came);
    for (const [fresh, old] of [
      [nearest(came.times(step), left), new BigNumber(step)],
      [new BigNumber(step), over.isZero() ? new BigNumber(1) : over],
    ] as const) {
      const missed = left.times(fresh).minus(came.times(old)).abs();
      if (missed.lte(off.times(old))) return !missed.isZero();
    }
  }
  return null;
}

/** How far rounding may put the cost of the units that come back from that of the units that left. */
function offOf(out: readonly Leg[], back: readonly Leg[]): BigNumber {
  // A cost is rounded to cents, or as coarsely as those of the lots that left
  // are written, and a total to a cent.
  const coarsest = BigNumber.max(
    CENT.times("0.5"),
    ...out.map((leg) => leg.costOff),
  );
  const off = sum(
    back.map((leg) =>
      leg.left.times(BigNumber.min(leg.costOff, coarsest)).plus(CENT),
    ),
  );
  return isRounded(out, back) === true
    ? off.plus(sum(back.map((leg) => leg.unitsOff.times(leg.cost))))
    : off;
}

/** Whether all the units come back at the whole cost of those that left, as a split's do. */
function isCarried(out: readonly Leg[], back: readonly Leg[]): boolean {
  return (
    isRounded(out, back) !== null &&
    costOf(back).minus(costOf(out)).abs().lte(offOf(out, back))
  );
}

/** The units of one commodity, in one cost currency, that an entry gives up and takes back in. */
class Lots {
  out: Leg[] = [];
  back: Leg[] = [];
  /** What units bought beside those that come back cost. */
  bought = ZERO;

  /** Leave out what is carried or bought, so that what stays was sold, or changed its cost. */
  settle(): void {
    this.match((leg) => JSON.stringify([leg.cost.toFixed(), lotOf(leg)]));
    this.match((leg) => leg.cost.toFixed());
    const split = new Map<string, { out: Leg[]; back: Leg[] }>();
    for (const side of ["out", "back"] as const) {
      for (const leg of this[side].filter((one) => !one.left.isZero())) {
        const lot = split.get(lotOf(leg)) ?? { out: [], back: [] };
        split.set(lotOf(leg), lot);
        lot[side].push(leg);
      }
    }
    for (const { out, back } of split.values()) {
      if (out.length > 0 && back.length > 0 && isCarried(out, back)) {
        for (const leg of [...out, ...back]) leg.left = ZERO;
      }
    }
    this.out = this.out.filter((leg) => !leg.left.isZero());
    this.back = this.back.filter((leg) => !leg.left.isZero());
    if (this.out.length === 0) return;
    // Units beside those that come back are a purchase, as of a dividend.
    // Every lot may come back under its date, or all of them in one posting at
    // their whole cost.
    const lots = new Set(this.out.map(lotOf));
    let back = this.back.filter((leg) => lots.has(lotOf(leg)));
    if (new Set(back.map(lotOf)).size !== lots.size) {
      const whole = this.back.find((leg) => isCarried(this.out, [leg]));
      back = whole === undefined ? this.back : [whole];
    }
    this.bought = costOf(this.back).minus(costOf(back));
    this.back = back;
  }

  /** Take units that come back at the cost they left at out of both sides. */
  private match(name: (leg: Leg) => string): void {
    const came = new Map<string, BigNumber>();
    for (const leg of this.back) {
      came.set(name(leg), (came.get(name(leg)) ?? ZERO).plus(leg.left));
    }
    const met = new Map<string, BigNumber>();
    for (const leg of this.out) {
      const key = name(leg);
      const same = BigNumber.min(leg.left, came.get(key) ?? ZERO);
      leg.left = leg.left.minus(same);
      came.set(key, (came.get(key) ?? ZERO).minus(same));
      met.set(key, (met.get(key) ?? ZERO).plus(same));
    }
    for (const leg of this.back) {
      const key = name(leg);
      const same = BigNumber.min(leg.left, met.get(key) ?? ZERO);
      leg.left = leg.left.minus(same);
      met.set(key, (met.get(key) ?? ZERO).minus(same));
    }
  }

  /**
   * What selling the units that left at the cost they come back at books, for
   * a lot that is held, times the units that come back.
   */
  get realizes(): BigNumber {
    const { out, back } = this;
    return unitsOf(out)
      .times(costOf(back))
      .minus(costOf(out).times(unitsOf(back)));
  }

  /** {@link realizes} in the cost currency, where the units come back at another cost. */
  get recosted(): BigNumber {
    const { out, back } = this;
    if (out.length === 0 || back.length === 0) return ZERO;
    if (costOf(back).minus(costOf(out)).abs().lte(offOf(out, back))) {
      return ZERO;
    }
    return new Division(this.realizes).div(unitsOf(back));
  }
}

/** A posting of a numbered amount, with its units read. */
type Numbered = { posting: JournalPostingPublic; units: BigNumber };

/** What the reductions without a price in one entry did. */
export class UnpricedSales {
  private readonly trades = new Map<string, Trade>();
  private numbered: Numbered[] | null = null;

  /** `roots` names the ledger's roots, assets first and expenses last. */
  constructor(
    private readonly entry: JournalTransactionPublic,
    private readonly roots: readonly string[],
  ) {}

  /** How a reduction without a price sold its units; null where they only carry their cost along. */
  kind(posting: JournalPostingPublic): Unpriced | null {
    this.numbered ??= this.entry.postings.flatMap((one) => {
      const units = decimal(one.units.number);
      return units === null ? [] : [{ posting: one, units }];
    });
    const commodity = posting.units.currency;
    const held = decimal(posting.units.number)!.lt(0);
    const against = this.numbered.filter(
      ({ units }) => !units.isZero() && units.gt(0) === held,
    );
    if (!against.some((one) => one.posting.units.currency === commodity)) {
      const lots =
        this.numbered.length === this.entry.postings.length &&
        this.numbered.every((one) => hasCost(one.posting));
      return against.length > 0 && lots ? null : "sold";
    }
    const currency = posting.cost!.currency;
    const key = JSON.stringify([commodity, currency, held]);
    let trade = this.trades.get(key);
    if (trade === undefined) {
      const of = { commodity, currency, held };
      trade = new Trade(this.entry.date, this.numbered, of, this.roots);
      this.trades.set(key, trade);
    }
    return trade.kind(posting);
  }
}

function hasCost(posting: JournalPostingPublic): boolean {
  return decimal(posting.cost?.number) !== null;
}

/** What a unit of a posting weighs in the entry: its cost, else its price, else itself. */
function perUnit(posting: JournalPostingPublic): {
  number: string;
  currency: string;
} {
  if (hasCost(posting)) return posting.cost!;
  if (posting.price && decimal(posting.price.number) !== null) {
    return posting.price;
  }
  return { number: "1", currency: posting.units.currency };
}

/** One commodity that an entry gives up and takes back in, in one cost currency, and what the rest of it posts. */
class Trade {
  /** 1 for a lot that is held; a short runs the other way round. */
  private readonly sign: number;
  private readonly lots = new Lots();
  private readonly others = new Map<string, Lots>();
  private readonly legs = new Map<JournalPostingPublic, Leg>();
  /** What each account was credited as income, or debited as an expense, a gain above nothing. */
  private readonly booked: BigNumber[];
  private income: BigNumber;
  private spent: BigNumber;
  /** What cash and other accounts, equity aside, took in; below nothing for what they paid. */
  private money = ZERO;
  /** What lots of other commodities took in. */
  private moved = ZERO;
  private movedOff = ZERO;
  /** Whether the units come back in another currency that income is booked in. */
  private readonly soldAbroad: boolean;
  private readonly verdict: Unpriced | null;

  constructor(
    private readonly day: string,
    numbered: readonly Numbered[],
    of: { commodity: string; currency: string; held: boolean },
    roots: readonly string[],
  ) {
    const { commodity, currency, held } = of;
    const [, , equityRoot, incomeRoot, expensesRoot] = roots;
    this.sign = held ? 1 : -1;
    const income = new Map<string, BigNumber>();
    const spent = new Map<string, BigNumber>();
    const take = (
      from: Map<string, BigNumber>,
      account: string,
      worth: BigNumber,
    ) => from.set(account, (from.get(account) ?? ZERO).minus(worth));
    const backIn = new Set<string>();
    const incomeIn = new Set<string>();
    let counted = ZERO;
    let digit = ZERO;
    const place = ({ account, cost }: JournalPostingPublic) =>
      JSON.stringify([
        account,
        decimal(cost?.number)?.toFixed(),
        cost?.currency,
        cost?.date,
        cost?.label ?? null,
      ]);
    const givenUp = new Set(
      numbered
        .filter(
          ({ posting, units }) =>
            posting.units.currency === commodity &&
            !posting.price &&
            units.lt(0) === held,
        )
        .map(({ posting }) => place(posting)),
    );
    for (const { posting, units } of numbered) {
      const { account } = posting;
      const root = account.split(":", 1)[0];
      const each = perUnit(posting);
      const worth = units.times(each.number);
      const isLot = hasCost(posting);
      const ours = posting.units.currency === commodity;
      const leaves = units.lt(0) === held;
      if (each.currency !== currency) {
        if (root === incomeRoot && !isLot) incomeIn.add(each.currency);
        else if (ours && !leaves) backIn.add(each.currency);
        continue;
      }
      if (root === incomeRoot && !isLot) {
        take(income, account, worth);
        digit = BigNumber.max(digit, digitOf(posting.units.number));
        continue;
      }
      const price = isLot ? lotPrice(posting) : null;
      if (price !== null) {
        const gain = units.times(price.minus(each.number)).negated();
        // A sale with its price is a row of its own, and so is one that this
        // entry takes back.
        const undoes =
          ours && !leaves && !gain.isZero() && givenUp.has(place(posting));
        if (undoes || (ours ? leaves : units.lt(0))) {
          counted = counted.plus(gain);
          this.money = this.money.plus(worth).minus(gain);
          continue;
        }
      }
      if (ours && (isLot || !leaves)) {
        this.legs.set(posting, this.add(this.lots, posting, units, leaves));
      } else if (isLot) {
        const other = this.others.get(posting.units.currency) ?? new Lots();
        this.others.set(posting.units.currency, other);
        const { costOff } = this.add(other, posting, units, units.lt(0));
        this.moved = this.moved.plus(worth);
        this.movedOff = this.movedOff.plus(costOff.times(units.abs()));
      } else if (root === expensesRoot) {
        take(spent, account, worth);
        digit = BigNumber.max(digit, digitOf(posting.units.number));
      } else if (root !== equityRoot) {
        this.money = this.money.plus(worth);
      }
    }
    this.booked = [...income.values(), ...spent.values()];
    this.income = sum(income.values());
    this.spent = sum(spent.values()).negated();
    if (!counted.isZero()) this.leaveOut(counted, digit);
    this.lots.settle();
    this.money = this.money.plus(this.lots.bought.times(this.sign));
    this.soldAbroad = [...backIn].some((one) => incomeIn.has(one));
    this.verdict = this.judge();
  }

  private add(
    lots: Lots,
    posting: JournalPostingPublic,
    units: BigNumber,
    leaves: boolean,
  ): Leg {
    const isLot = hasCost(posting);
    const each = perUnit(posting);
    const digit = digitOf(posting.units.number);
    const leg: Leg = {
      units: units.abs(),
      cost: new BigNumber(each.number),
      // A dateless cost serializes as `""`.
      date: isLot ? posting.cost!.date || null : this.day,
      label: isLot ? (posting.cost!.label ?? null) : null,
      // Whole shares are counted, not rounded, and funds round to hundredths
      // or finer.
      unitsOff: digit.lte(CENT) ? digit.times("0.5") : ZERO,
      costOff: digitOf(each.number).times("0.5"),
      left: units.abs(),
    };
    (leaves ? lots.out : lots.back).push(leg);
    return leg;
  }

  /** Take the gains of the entry's own rows out of what income and expenses take. */
  private leaveOut(counted: BigNumber, digit: BigNumber): void {
    let left = counted;
    if (left.lt(0) && this.spent.gt(0)) {
      const loss = BigNumber.min(this.spent, left.negated());
      this.spent = this.spent.minus(loss);
      left = left.plus(loss);
    }
    this.income = this.income.minus(left);
    // Booking rounds the amount it fills in, and a `@@` total keeps 28 digits
    // of its price: cash has the rest.
    if (this.income.abs().lte(digit)) {
      this.money = this.money.minus(this.income);
      this.income = ZERO;
    }
    if (this.spent.abs().lte(digit)) {
      this.money = this.money.plus(this.spent);
      this.spent = ZERO;
    }
  }

  kind(posting: JournalPostingPublic): Unpriced | null {
    const leg = this.legs.get(posting)!;
    if (this.verdict === null || leg.left.isZero()) return null;
    if (this.verdict === "distribution") {
      const atCost = leg.cost.times(unitsOf(this.lots.out));
      return atCost.lt(this.money) ? "distribution" : null;
    }
    return leg.left.lt(leg.units) ? "in_part" : this.verdict;
  }

  /** What was done with the units that are left once the carried ones are out. */
  private judge(): Unpriced | null {
    const { out, back } = this.lots;
    if (out.length === 0) return null;
    if (this.income.isZero() && this.spent.isZero()) {
      return back.length === 0 && this.soldAbroad ? "sold" : null;
    }
    const money = this.money.times(this.sign);
    const moved = this.moved.times(this.sign);
    if (back.length === 0) {
      // Units that an expense takes at their cost are spent, as a fee paid in
      // them is, not sold.
      return !this.income.isZero() || money.plus(moved).gt(0) ? "sold" : null;
    }
    const kept = costOf(out).minus(costOf(back));
    const rounding = offOf(out, back);
    if (!moved.isZero()) {
      const short = BigNumber.min(
        costOf(out).minus(moved).abs(),
        kept.minus(moved).abs(),
      );
      // Lots of other commodities took what the units left of their cost.
      if (short.lte(rounding.plus(this.movedOff))) return null;
    }
    const wholeCost = kept.abs().lte(rounding);
    const asMany = unitsOf(out).eq(unitsOf(back));
    const isNew =
      back.every((leg) => leg.date === this.day) &&
      out.every((leg) => leg.date !== null && leg.date < this.day);
    if ((isNew || !wholeCost) && this.takesDifference(wholeCost)) {
      return "bought_back";
    }
    if (wholeCost) {
      // Whole shares that miss a fraction, and cash for it: their cost,
      // rounded, does not show it.
      return money.gt(0) && isRounded(out, back) === null ? "in_part" : null;
    }
    const wholeShares = back.every((leg) => leg.left.isInteger());
    const oneOfEach = sum(back.map((leg) => leg.cost));
    if (wholeShares && !asMany && kept.gt(0) && kept.lt(oneOfEach)) {
      return "in_part";
    }
    if (isNew && this.isNear()) return "bought_back";
    // A dividend is credited, never debited.
    const lost = this.income.negated().gt(rounding);
    if (kept.lt(0)) return lost ? "bought_back" : null;
    // Lots of others that income paid for were bought, not spun off.
    const spunOff =
      moved.gt(0) &&
      moved.lt(kept) &&
      moved.minus(this.income).abs().gt(this.movedOff);
    if (!asMany || lost || spunOff) return "in_part";
    // As many units at a lower cost: a return of capital, where only what
    // exceeds the cost is a gain.
    return this.income.gt(0) && back.some((leg) => leg.cost.isZero())
      ? "distribution"
      : null;
  }

  /**
   * Whether income, or income net of expenses, takes most of what selling at
   * the new cost realizes. Beside units that come back at their whole cost an
   * expense is a fee, unless it is just that difference.
   */
  private takesDifference(wholeCost: boolean): boolean {
    const { out, back } = this.lots;
    const came = unitsOf(back);
    const realizes = this.lots.realizes.times(this.sign);
    if (realizes.abs().lte(offOf(out, back).times(unitsOf(out)))) return false;
    // Another commodity sold and bought back in the entry has its own share in
    // what is booked.
    let elsewhere = ZERO;
    for (const other of this.others.values()) {
      other.settle();
      elsewhere = elsewhere.plus(other.recosted);
    }
    const booked = [this.income];
    if (!wholeCost) booked.push(this.income.minus(this.spent));
    const takesHalf = (gain: BigNumber) =>
      realizes.gt(0)
        ? gain.times(came).times(2).gte(realizes)
        : gain.times(came).times(2).lte(realizes);
    return (
      this.booked.some((gain) => gain.times(came).eq(realizes)) ||
      booked.some((gain) => takesHalf(gain) || takesHalf(gain.minus(elsewhere)))
    );
  }

  /** Whether the units that came back were bought for about what those that left fetched. */
  private isNear(): boolean {
    const { out, back } = this.lots;
    const paid = costOf(back).times(unitsOf(out));
    const gain = this.income.minus(this.spent).times(this.sign);
    const fetched = costOf(out).plus(gain).times(unitsOf(back));
    return fetched.minus(paid).abs().times(4).lte(paid);
  }
}
