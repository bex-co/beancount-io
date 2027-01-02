import BigNumber from "bignumber.js";
import type { ReportAccounts } from "@/foundation/rustledger";
import { writtenScale } from "@/foundation/rustledger/decimal-context";
import {
  legsOf,
  listed,
  rootOf,
  sumOf,
  textOf,
  type Leg,
  type Transaction,
} from "./lot-legs";
import { isNamed, isNamedForGains, isOption } from "./trade-accounts";

/**
 * Sales whose gain no posting takes (w31-routine/800).
 *
 * A lot weighs at its cost, whatever its price. `-4 ACME {100 USD} @ 120 USD`
 * beside `Assets:Cash` with no amount puts 400 USD in the bank: the sale
 * brought in 480, bean-check passes, and only `capital-gains` reads the price.
 * The same of a loss, and of a short bought back.
 *
 * An entry of this shape may be right, so what is refused is only money: an
 * account that takes the cash of trades, by its name or by what the ledger does
 * with it. This is the part of `bea`'s rule that refuses (`untaken_gains.py`).
 * Where `bea` writes the entry and remarks on it, nothing is said here.
 */
export const UNTAKEN_GAIN_CODE = "UNTAKEN_GAIN";

/** A posting at a cost, as it is booked: units of one lot. */
export interface Costed {
  leg: Leg;
  lot: {
    perUnit: BigNumber;
    /** The decimals that the cost per unit is written with. */
    scale: number;
    currency: string;
    date: string;
    cost: string;
  };
  /** Whether its account holds units of the other sign, which it takes. */
  closes: boolean;
  /** Whether its price is a total (`@@`), where its line tells. */
  isTotal: boolean | undefined;
}

/** The posting that an entry gives no amount. */
export interface Blank {
  account: string;
  /** Whether `leg` is what Beancount filled it with. */
  isFilled: (leg: Leg) => boolean;
}

/** What the rest of the ledger says of an entry. */
export interface LedgerAround {
  roots: ReportAccounts["roots"];
  /** Whether trades in lots are settled with the account, in the currency. */
  settles: (account: string, currency: string) => boolean;
  /** Whether the account ever holds the commodity at cost. */
  holds: (account: string, commodity: string) => boolean;
  onDay: (date: string) => Transaction[];
  /** The account to book a gain to, as a message names it. */
  gainsAccount: string;
}

interface UntakenGain {
  /** The first of the sales. */
  leg: Leg;
  /** What is wrong, and the postings to send. */
  message: (isFirst: boolean) => string;
}

interface Amount {
  number: BigNumber;
  currency: string;
}

/** A posting at a price that closes a lot, without what goes on at its cost. */
interface Sale extends Costed {
  /** The units sold, and those that only move. */
  units: BigNumber;
  moved: BigNumber;
  /** What the units sold weigh at their price, and at their cost. */
  total: BigNumber;
  cost: BigNumber;
}

/** The most that the rounding of a price is held to come to, in cents. */
const MOST_ROUNDING = 50;
/** More amounts than this are not added up in every way there is. */
const SUMMED = 10;
/** How much of a gain a fee or a tax may take off the amount that holds it. */
const OFF_GAIN = 0.35;

/** The decimals of each currency's money: 2 for USD, none for JPY. */
const MONEY_PLACES = new Map(
  Intl.supportedValuesOf("currency").map((currency) => {
    const format = new Intl.NumberFormat("en", { style: "currency", currency });
    return [currency, format.resolvedOptions().maximumFractionDigits!];
  }),
);

/** The decimals of an amount in `currency`, which may be a coin. */
const placesOf = (currency: string) => MONEY_PLACES.get(currency) ?? 8;

const centOf = (currency: string) =>
  new BigNumber(1).shiftedBy(-placesOf(currency));

/**
 * An amount rounded to `places`. One that is no whole number has its cents, as
 * Beancount rounds the amount it fills in to the decimals of those typed:
 * beside `86.4 USD`, a gain of 37.06 USD would be 37.1.
 */
function moneyText(
  { number, currency }: Amount,
  places = placesOf(currency),
): string {
  const rounded = number.dp(places, BigNumber.ROUND_HALF_UP);
  const shown = rounded.isInteger()
    ? 0
    : Math.max(rounded.decimalPlaces()!, Math.min(places, 2));
  return `${rounded.toFixed(shown)} ${currency}`;
}

const costOf = ({ leg, lot }: Costed): Amount => ({
  number: leg.units.times(lot.perUnit),
  currency: lot.currency,
});

/** Whether a posting at a cost closes a lot, or a short, at a price. */
const isSale = ({ leg, lot, closes }: Costed): boolean =>
  closes &&
  Boolean(leg.posting.price?.number) &&
  leg.posting.price!.currency === lot.currency;

/** What a posting is worth at its price, and with none what its units are. */
function worthOf({ posting, units, currency }: Leg): Amount {
  const { price } = posting;
  return price?.number && price.currency
    ? { number: units.times(price.number), currency: price.currency }
    : { number: units, currency };
}

/** What postings that weigh `weights` leave for one more, in each currency. */
const leftBy = (weights: readonly Amount[]): Amount[] =>
  [...Map.groupBy(weights, ({ currency }) => currency)].map(
    ([currency, alike]) => ({
      number: sumOf(alike.map(({ number }) => number)).negated(),
      currency,
    }),
  );

/**
 * The posting to `account` with the amounts `due`, to the cent, or finer where
 * one of the `others` states its money finer.
 */
const withAmounts = (
  account: string,
  due: readonly Amount[],
  others: readonly Leg[],
): string[] =>
  due.flatMap(({ number, currency }) => {
    const typed = others
      .filter(({ posting }) => !posting.cost && !posting.price)
      .filter((leg) => leg.currency === currency)
      .map(({ posting }) => writtenScale(posting.units!.number!));
    const places = Math.max(placesOf(currency), ...typed);
    return number.dp(places, BigNumber.ROUND_HALF_UP).isZero()
      ? []
      : `${account} ${moneyText({ number, currency }, places)}`;
  });

/**
 * What the posting with no amount is to get once the sales of its entry name
 * their lots, as a message says it: the gain is left with none in its place.
 * Undefined where it takes the gain itself. `isUnnamed` tells a posting that
 * names no lot yet.
 */
export function amountOfBlank(
  entry: Transaction,
  costed: readonly Costed[],
  { account, isFilled }: Blank,
  isUnnamed: (leg: Leg) => boolean,
  { income, equity, expenses }: ReportAccounts["roots"],
): string | undefined {
  const isIncome = (name: string) => rootOf(name) === income;
  const isFlow = (name: string) =>
    [income, equity, expenses].includes(rootOf(name));
  if (isIncome(account) || (isFlow(account) && isNamedForGains(account))) {
    return undefined;
  }
  const legs = legsOf(entry).filter((leg) => !isFilled(leg));
  const gain = legs.find(
    (leg) =>
      !leg.posting.cost &&
      isFlow(leg.account) &&
      isNamed(leg.account, "takesGains") &&
      !isNamed(leg.account, "otherIncome"),
  );
  const others = legs.filter((leg) => leg !== gain);
  const due = leftBy(
    others.map((leg) => {
      const at = costed.find((one) => one.leg.posting === leg.posting);
      return at && !isSale(at) ? costOf(at) : worthOf(leg);
    }),
  );
  const traded = others
    .filter(({ posting }) => posting.cost || posting.price)
    .map(({ currency }) => currency);
  const isOpen =
    due.some((one) => !one.number.isZero() && traded.includes(one.currency)) ||
    others.some(
      (leg) =>
        // Income whose name does not say of what kind may be the gain.
        (isIncome(leg.account) &&
          !isNamed(leg.account, "otherIncome") &&
          !leg.units.isZero()) ||
        (isUnnamed(leg) && leg.price === undefined),
    );
  const needs = `${account} then needs its amount`;
  if (isOpen) return needs;
  const forms = withAmounts(account, due, others);
  return forms.length > 0
    ? `${needs}: ${listed(forms)}`
    : `Leave out ${account}, which gets nothing`;
}

/** The postings that pay for the lots `entry` buys, or take what it sold for. */
export function settledBy(
  entry: Transaction,
  { assets, liabilities, income }: ReportAccounts["roots"],
): Leg[] {
  if (!entry.postings.some(({ cost }) => cost)) return [];
  const legs = legsOf(entry);
  const lots = legs.filter(({ posting }) => posting.cost);
  const buys = lots.some(({ units }) => units.isPositive());
  const sells =
    lots.some(({ units, price }) => units.isNegative() && price) &&
    legs.some(({ account }) => rootOf(account) === income);
  return legs.filter(
    ({ posting, account, units }) =>
      !posting.cost &&
      !posting.price &&
      [assets, liabilities].includes(rootOf(account)) &&
      !units.isZero() &&
      (units.isNegative() ? buys : sells),
  );
}

/** Whether `to` takes units of the lot that `from` gives up, at its cost. */
const goesOn = (from: Costed, to: Costed): boolean =>
  to.leg.account !== from.leg.account &&
  to.leg.currency === from.leg.currency &&
  to.leg.units.s !== from.leg.units.s &&
  to.lot.date === from.lot.date &&
  to.lot.currency === from.lot.currency &&
  to.lot.perUnit.eq(from.lot.perUnit);

/** The units that an entry sells, without those that go on at their cost. */
function salesOf({ date }: Transaction, costed: readonly Costed[]) {
  const beside = costed.filter((one) => !isSale(one));
  const left = new Map(beside.map((one) => [one, one.leg.units.abs()]));
  const sales = costed.filter(isSale).map((one): Sale => {
    const { leg, lot } = one;
    let units = leg.units.abs();
    for (const to of beside.filter((other) => goesOn(one, other))) {
      const moved = BigNumber.min(units, left.get(to)!);
      units = units.minus(moved);
      left.set(to, left.get(to)!.minus(moved));
    }
    const sold = units.times(leg.units.s!);
    return {
      ...one,
      units: sold,
      moved: leg.units.minus(sold),
      total: sold.times(leg.posting.price!.number!),
      cost: sold.times(lot.perUnit),
    };
  });
  return {
    sales: sales.filter(({ units }) => !units.isZero()),
    beside,
    /** Whether units come in with the date of another lot, as in a merger. */
    keepsDates: beside.some(
      (one) =>
        one.leg.units.isPositive() &&
        one.lot.date < date &&
        !left.get(one)!.isZero(),
    ),
  };
}

/** Whether the price of a sale is its cost, or one is rounded to the other. */
function isAtCost({ leg, lot, isTotal, total, cost }: Sale): boolean {
  if (isTotal === undefined) return false;
  if (isTotal) return cost.minus(total).abs().lte(centOf(lot.currency));
  const price = leg.posting.price!.number!;
  const places = Math.max(Math.min(writtenScale(price), lot.scale), 2);
  return lot.perUnit.minus(price).abs().lt(new BigNumber(1).shiftedBy(-places));
}

/** How far the digits of its price and its units can put a sale off. */
function roundingOf({ leg, isTotal }: Sale): BigNumber {
  if (isTotal !== false) return new BigNumber(0);
  const price = leg.posting.price!.number!;
  const places = writtenScale(leg.posting.units!.number!);
  return BigNumber.max(
    leg.units.abs().shiftedBy(-writtenScale(price)),
    places > 0 ? new BigNumber(price).abs().shiftedBy(-places) : 0,
  ).div(2);
}

/** Whether some of `numbers` add up to one that is `wanted`. */
function addUp(
  numbers: readonly BigNumber[],
  wanted: (sum: BigNumber) => boolean,
): boolean {
  if (numbers.length > SUMMED) return numbers.some(wanted);
  const sums: BigNumber[] = [];
  for (const number of numbers) {
    sums.push(number, ...sums.map((sum) => sum.plus(number)));
  }
  return sums.some(wanted);
}

/** The numbers in an option's name that may be its strike: `AAPL_150P`. */
const strikesOf = (option: string): BigNumber[] =>
  (option.match(/\d+(?:\.\d+)?/gu) ?? []).flatMap((digits) => {
    const strike = new BigNumber(digits);
    return digits.length === 8 ? [strike, strike.div(1000)] : [strike];
  });

/**
 * Whether options that went for nothing beside a trade in their shares may have
 * their premium in the cost of those. They do not where the cash is the strike
 * once the gain is booked. So it is of anything that goes for nothing while
 * other units come in. `costed` are the postings at a cost, and `gain` what
 * those `sold` of them gain, all in one currency.
 */
function isAssigned(
  costed: readonly Costed[],
  sold: readonly Sale[],
  coming: readonly Costed[],
  gain: BigNumber,
  slack: BigNumber,
): boolean {
  const free = sold.filter(({ total }) => total.isZero());
  const options = free.filter(({ leg }) => isOption(leg.currency));
  const shares = costed.filter(({ leg }) => !isOption(leg.currency));
  const mayBe =
    coming.length > 0
      ? free.length > 0
      : options.length > 0 && shares.length > 0;
  if (!mayBe) return false;
  const count = sumOf(shares.map(({ leg }) => leg.units));
  const strikes = options.flatMap(({ leg }) => strikesOf(leg.currency));
  const isAtStrike = (cash: BigNumber) =>
    !count.isZero() &&
    strikes.some((strike) => cash.plus(count.times(strike)).abs().lte(slack));
  const cash = sumOf(costed.map((one) => costOf(one).number)).negated();
  return isAtStrike(cash) || !isAtStrike(cash.plus(gain));
}

/**
 * The gain that `entry` leaves in `blank`, its posting with no amount, which
 * takes the cash of its sales. `costed` are its postings at a cost.
 *
 * Nothing is found where a posting takes the gain, or may have it in its
 * amount; where the price is the cost, or rounded from it; where the units go
 * on at their cost; and where an option went for nothing beside its shares,
 * unless the cash is off the strike by the premium. A parse that places no
 * posting does not tell which one has no amount (`undefined`): then an entry is
 * found that is judged again with its lines.
 */
export function untakenGain(
  entry: Transaction,
  costed: readonly Costed[],
  blank: Blank | undefined,
  around: LedgerAround,
): UntakenGain | undefined {
  const { roots } = around;
  const { sales, beside, keepsDates } = salesOf(entry, costed);
  if (sales.length === 0 || keepsDates) return undefined;
  const isOwned = (account: string) =>
    [roots.assets, roots.liabilities].includes(rootOf(account));
  const others = legsOf(entry).filter((leg) =>
    blank ? !blank.isFilled(leg) : !isOwned(leg.account),
  );

  const isCash = (account: string, currency: string) =>
    isOwned(account) &&
    !isNamed(account, "noCash") &&
    !isNamed(account, "holdsGains") &&
    // What it sells is held there.
    (sales.some(({ leg }) => `${leg.account}:`.startsWith(`${account}:`)) ||
      account.endsWith(`:${currency}`) ||
      isNamed(account, "cash") ||
      (rootOf(account) === roots.liabilities && isNamed(account, "debt")) ||
      around.settles(account, currency));
  const isTransfer =
    blank !== undefined &&
    sales.every(
      ({ leg }) =>
        leg.units.isNegative() &&
        leg.account !== blank.account &&
        around.holds(blank.account, leg.currency),
    );

  /** What the units sold in `currency` gain, where no posting takes it. */
  const untakenIn = (currency: string): BigNumber | undefined => {
    const isIn = ({ lot }: Costed) => lot.currency === currency;
    const sold = sales.filter(isIn);
    const cent = centOf(currency);
    const gain = sumOf(sold.map(({ cost, total }) => cost.minus(total)));
    if (gain.abs().lt(cent.div(2)) || sold.every(isAtCost)) return undefined;
    if (blank && !isTransfer && !isCash(blank.account, currency)) {
      return undefined;
    }
    const inCost = (all: readonly Costed[]) =>
      sumOf(all.filter(isIn).map((one) => costOf(one).number));
    const cost = inCost(costed);
    const coming = beside.filter(
      (one) => isIn(one) && one.leg.units.isPositive(),
    );
    const came = inCost(coming);
    // Units of the same cost take the place of those that leave.
    if (coming.length > 0 && cost.abs().lt(cent)) return undefined;

    const slack = BigNumber.max(
      cent,
      BigNumber.min(sumOf(sold.map(roundingOf)), cent.times(MOST_ROUNDING)),
    );
    const isTheGain = (number: BigNumber) => gain.plus(number).abs().lte(slack);
    const money = others
      .filter(({ posting, units }) => !posting.cost && !units.isZero())
      .map((leg) => ({ ...worthOf(leg), account: leg.account }))
      .filter((one) => one.currency === currency);
    const mayHold = ({ account, number }: (typeof money)[number]): boolean => {
      const root = rootOf(account);
      const isIncome = root === roots.income;
      const size = number.abs();
      // What pays for the shares of a vest is no gain.
      const unpaid = number.plus(came).abs();
      if (isIncome) {
        const isPay = !came.isZero() && unpaid.lte(cent);
        if (!isPay && !isNamed(account, "otherIncome")) return true;
        if (gain.isNegative() && isNamed(account, "interest")) return true;
      } else if (
        root === roots.equity ||
        isNamed(account, root === roots.expenses ? "takesGains" : "holdsGains")
      ) {
        return true;
      }
      // Any other amount may have the gain in it, less a fee or a tax.
      const most = isIncome && unpaid.lt(size) ? size.minus(came) : size;
      return (
        number.s !== gain.s &&
        most.gte(gain.abs().times(1 - OFF_GAIN)) &&
        (!isOwned(account) ||
          (most.lte(gain.abs().times(1 + OFF_GAIN)) &&
            !isCash(account, currency)))
      );
    };
    // What goes to the bank is no gain, though it may come to as much.
    const taking = money.filter(({ account }) => !isCash(account, currency));
    if (
      money.some(mayHold) ||
      addUp(
        taking.map(({ number }) => number),
        isTheGain,
      )
    ) {
      return undefined;
    }

    if (blank && isAssigned(costed.filter(isIn), sold, coming, gain, slack)) {
      return undefined;
    }

    const isBookedApart = around
      .onDay(entry.date)
      .filter((other) => other !== entry)
      .filter(({ postings }) => !postings.some((posting) => posting.cost))
      .flatMap(legsOf)
      .some(
        ({ account, units, currency: paidIn }) =>
          [roots.income, roots.equity].includes(rootOf(account)) &&
          paidIn === currency &&
          isTheGain(units),
      );
    return isBookedApart ? undefined : gain;
  };

  const gains = [...new Set(sales.map(({ lot }) => lot.currency))].flatMap(
    (currency): Amount[] => {
      const number = untakenIn(currency);
      return number ? [{ number, currency }] : [];
    },
  );
  const found = sales.filter(({ lot }) =>
    gains.some(({ currency }) => currency === lot.currency),
  );
  if (found.length === 0) return undefined;

  /** What the posting with no amount is to get, with each sale at its price. */
  const due = () =>
    leftBy([
      ...others
        .filter(
          ({ posting }) => !sales.some((one) => one.leg.posting === posting),
        )
        .map((leg) => {
          const at = costed.find((one) => one.leg.posting === leg.posting);
          return at ? costOf(at) : worthOf(leg);
        }),
      ...sales.map(({ lot, total, moved }) => ({
        number: total.plus(moved.times(lot.perUnit)),
        currency: lot.currency,
      })),
    ]);
  return {
    leg: found[0]!.leg,
    // Only a parse that places the postings has its messages read.
    message: (isFirst) =>
      blank
        ? messageOf({
            filled: legsOf(entry).filter(blank.isFilled).map(worthOf),
            account: blank.account,
            paid: withAmounts(blank.account, due(), others),
            gains,
            found,
            sales,
            isTransfer,
            gainsAccount: around.gainsAccount,
            isFirst,
          })
        : "",
  };
}

/** What an entry does with its gain, and how to send it. */
function messageOf({
  filled,
  account,
  paid,
  gains,
  found,
  sales,
  isTransfer,
  gainsAccount,
  isFirst,
}: {
  /** What Beancount puts in `account`, the posting with no amount. */
  filled: readonly Amount[];
  account: string;
  /** That posting with its amounts. */
  paid: readonly string[];
  gains: readonly Amount[];
  /** The sales that make the gains. */
  found: readonly Sale[];
  sales: readonly Sale[];
  isTransfer: boolean;
  gainsAccount: string;
  isFirst: boolean;
}): string {
  const [first, ...more] = found;
  const { lot, units, total, cost } = first!;
  const inMoney = (number: BigNumber) =>
    moneyText({ number: number.abs(), currency: lot.currency });
  const nounOf = ({ number }: Amount) =>
    number.isNegative() ? "loss" : "gain";
  const gained = gains.map(
    (gain) =>
      `the ${nounOf(gain)} of ${moneyText({ ...gain, number: gain.number.abs() })}`,
  );
  const together =
    more.length > 0
      ? ` that it and ${more.length} more posting${more.length > 1 ? "s" : ""} make`
      : "";
  const part = (sale: Sale, sold: BigNumber, as: Partial<Leg> = {}) =>
    textOf({ ...sale.leg, units: sold, ...as }, sale.lot.cost);
  const isSplit = sales.some(({ moved }) => !moved.isZero());
  const sentences = [
    `${part(first!, units)} is worth ${inMoney(total)} at its price and ${inMoney(cost)} at its cost, and no posting takes ${gained.join(" and ")}${together}`,
  ];
  if (isFirst) {
    const gets = filled.map((one) => moneyText(one)).join(" and ");
    sentences.push(
      `Beancount weighs a lot at its cost, so ${account}, which states no amount, would get ${gets || "nothing"}`,
    );
  }
  const book = `and book the ${nounOf(gains[0]!)} to ${gainsAccount}, as the one posting with no amount`;
  sentences.push(
    paid.length > 0
      ? `Give ${account} its amount, ${book}: ${listed(paid)}`
      : `Leave out ${account}, which gets nothing, ${book}`,
  );
  if (isSplit) {
    const forms = sales.flatMap((sale) => [
      part(sale, sale.units),
      ...(sale.moved.isZero()
        ? []
        : [part(sale, sale.moved, { price: undefined })]),
    ]);
    sentences.push(
      `Give the units that only move a posting of their own, with no price: ${listed(forms)}`,
    );
  } else if (isTransfer) {
    const forms = sales.flatMap((sale) => [
      part(sale, sale.units, { price: undefined }),
      part(sale, sale.units.negated(), { account, price: undefined }),
    ]);
    sentences.push(
      `If the units moved to ${account} instead, leave the price out: ${listed(forms)}`,
    );
  }
  return sentences.join(". ");
}
