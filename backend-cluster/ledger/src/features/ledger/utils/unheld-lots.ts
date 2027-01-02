import type { ReportAccounts } from "@/foundation/rustledger";
import { keyOf, type Holding, type Lot } from "./lot-holding";
import {
  leftBy,
  legsOf,
  rootOf,
  sumOf,
  worthOf,
  type Amount,
  type Leg,
  type Transaction,
} from "./lot-legs";
import { isCostItsPrice, type Blank } from "./untaken-gains";

/**
 * Lots that an entry gives up from an account that does not hold them
 * (w31-routine/801).
 *
 * Beancount takes a lot only from an account that holds the commodity. Sent
 * from one that holds none, `-5 ACME {100 USD, 2024-03-01} @ 120 USD` opens a
 * short at that cost: bean-check passes, the lot stays whole in the account
 * that has it, the gain is booked, and `capital-gains` has no sale. `bea`
 * refuses such a posting in the entries it writes (`unheld_lots.py`), and so
 * do the entry writes here, by a shorter form of its rule.
 *
 * A short opened on purpose looks much the same. It costs what it sells for,
 * on its own day, and books no gain.
 */
export const UNHELD_LOT_CODE = "UNHELD_LOT";

/** A posting at a cost, and the lot it is booked at. */
export interface AtCost {
  leg: Leg;
  lot: Lot;
}

/** What one account has of a commodity. */
export interface Held {
  account: string;
  holding: Holding;
}

/** What the rest of the ledger says of an entry. */
export interface LedgerAround {
  roots: ReportAccounts["roots"];
  methodOf: (account: string) => string;
  holdingOf: (leg: Leg) => Holding | undefined;
  /** What the accounts have of each commodity, before the entry. */
  holders: ReadonlyMap<string, readonly Held[]>;
}

/** An entry, and what the parse of its lines adds to it as it is booked. */
export interface Sent {
  entry: Transaction;
  atCost: readonly AtCost[];
  /** The posting with no amount, null for none, undefined where unknown. */
  blank: Blank | null | undefined;
}

export const isGiven = ({ leg }: AtCost) => leg.units.lt(0);

export const isSameCost = (a: Lot, b: Lot) =>
  a.currency === b.currency &&
  a.perUnit.minus(b.perUnit).abs().lte(a.perUnit.abs().times("1e-12"));

const isSameLot = (a: Lot, b: Lot) => isSameCost(a, b) && a.date === b.date;

export const lotsOf = ({ holding }: Held) => [...holding.lots.values()];

/** Whether a posting is priced at something else than its cost. */
export const isTraded = ({ leg, lot }: AtCost): boolean =>
  leg.price !== undefined && !isCostItsPrice(leg, lot);

/** The postings that add units of a posting's commodity to its account. */
const addedBeside = ({ leg }: AtCost, atCost: readonly AtCost[]) =>
  atCost.filter((one) => !isGiven(one) && keyOf(one.leg) === keyOf(leg));

/** What a posting weighs in its entry. */
function weightOf(leg: Leg, atCost: readonly AtCost[]): Amount {
  const lot = atCost.find((one) => one.leg.posting === leg.posting)?.lot;
  return lot
    ? { number: lot.units.times(lot.perUnit), currency: lot.currency }
    : worthOf(leg);
}

/**
 * Whether an entry posts to an account under `root`. Beancount leaves a posting
 * out that it has nothing to fill in, so this is undefined where the parse does
 * not tell which one has no amount.
 */
export function postsTo(
  root: string,
  { entry, blank }: Sent,
): boolean | undefined {
  const isUnder = (account: string) => rootOf(account) === root;
  if (entry.postings.some(({ account }) => isUnder(account))) return true;
  return blank === undefined
    ? undefined
    : blank !== null && isUnder(blank.account);
}

/**
 * Whether the ledger tells if an account holds what a posting gives up. Only an
 * asset has to: a debt is owed. An account booked `NONE` matches no lots, and
 * one with an entry that booking refused may hold more.
 */
export const isTold = (
  leg: Leg,
  { roots, methodOf, holdingOf }: LedgerAround,
): boolean =>
  rootOf(leg.account) === roots.assets &&
  methodOf(leg.account) !== "NONE" &&
  holdingOf(leg)?.isUnread === false;

/**
 * The postings that give units up where their account has none left before the
 * entry.
 */
export function lackingIn(
  atCost: readonly AtCost[],
  around: LedgerAround,
): AtCost[] {
  const left = new Map<string, Lot["units"]>();
  return atCost.filter((one) => {
    const { leg, lot } = one;
    if (!isGiven(one) || !isTold(leg, around)) return false;
    const holding = around.holdingOf(leg)!;
    const long = left.get(keyOf(leg)) ?? holding.long;
    left.set(keyOf(leg), long.plus(leg.units));
    if (long.gt(0)) return false;
    // Units that come and go in one entry, as shares that vest do.
    const through = sumOf(
      addedBeside(one, atCost)
        .filter((added) => added.lot.cost === lot.cost)
        .map((added) => added.leg.units),
    );
    return through.plus(leg.units).lt(0);
  });
}

/** Whether some account has the lot that a posting gives up. */
const isHeld = ({ leg, lot }: AtCost, { holders }: LedgerAround): boolean =>
  holders
    .get(leg.currency)!
    .flatMap(lotsOf)
    .some((its) => its.units.gt(0) && isSameLot(its, lot));

/** Whether no gain that an entry posts is that of `one`, as of a short. */
const keepsGainOut = (one: AtCost, sent: Sent, { roots }: LedgerAround) =>
  postsTo(roots.income, sent) === false ||
  (!isTraded(one) && sent.atCost.some(isTraded));

/** Whether an entry trades a posting's units for money, and moves none. */
export const isForMoney = (
  { leg }: AtCost,
  { entry, atCost }: Sent,
  { roots: { assets, liabilities } }: LedgerAround,
): boolean =>
  legsOf(entry).some(
    ({ posting, account }) =>
      !posting.cost && [assets, liabilities].includes(rootOf(account)),
  ) &&
  !atCost.some((one) => !isGiven(one) && one.leg.currency === leg.currency);

/**
 * Whether an entry closes a short that `one` takes the place of, as a roll, an
 * assignment, and a split or a transfer of a short do.
 */
function closesShort(one: AtCost, sent: Sent, around: LedgerAround): boolean {
  const { leg, lot } = one;
  const isSold = isForMoney(one, sent, around);
  const isPlaceOf = ({ account, currency }: Leg) =>
    currency === leg.currency ||
    // An account that is named for its commodity.
    account.replace(currency, leg.currency) === leg.account;
  return sent.atCost.some(
    (closing) =>
      !isGiven(closing) &&
      around.holdingOf(closing.leg)?.isShort === true &&
      closing.lot.date <= lot.date &&
      (isSold || isPlaceOf(closing.leg)),
  );
}

/** Whether units come in with a date before the entry that no lot given has. */
function keepsDate({ entry, atCost }: Sent, commodity?: string): boolean {
  const own = atCost.filter(
    ({ leg }) => commodity === undefined || leg.currency === commodity,
  );
  const given = own.filter(isGiven).map(({ lot }) => lot.date);
  return own.some(
    (one) =>
      !isGiven(one) &&
      one.lot.date < entry.date &&
      !given.includes(one.lot.date),
  );
}

/**
 * Whether a posting that lacks its lot was meant to give one up, and not to
 * open a short. Where the parse does not tell if the entry posts to income,
 * one that may be is found, to be judged again with its lines.
 */
function namesLot(one: AtCost, sent: Sent, around: LedgerAround): boolean {
  const { leg, lot } = one;
  const { entry, atCost } = sent;
  const { roots, holders, holdingOf } = around;
  const units = leg.units.abs();
  const gains = postsTo(roots.income, sent);
  const { isShort } = holdingOf(leg)!;
  const others = holders
    .get(leg.currency)!
    .filter(
      ({ account }) =>
        account !== leg.account && rootOf(account) === roots.assets,
    );
  const isElsewhere = others.some((held) =>
    lotsOf(held).some((its) => its.units.gte(units) && isSameCost(its, lot)),
  );

  const added = addedBeside(one, atCost);
  // A short that another account has is split or covered here.
  const isOfShort = others
    .flatMap(lotsOf)
    .some(
      (its) => its.units.lt(0) && added.some((to) => isSameLot(its, to.lot)),
    );
  if (isOfShort) return false;
  if (added.length > 0 && lot.date === entry.date) {
    // The account may as well buy and sell, or sell short and buy back.
    if (leg.price !== undefined && !isTraded(one)) return false;
    if (keepsDate(sent, leg.currency)) return true;
    const [own, rest] = [true, false].map((isOwn) =>
      legsOf(entry).filter(
        ({ currency }) => (currency === leg.currency) === isOwn,
      ),
    );
    const isSplit =
      own!.every(({ posting }) => posting.cost && !posting.price) &&
      leftBy(rest!.map((other) => weightOf(other, atCost))).every(
        ({ number }) => number.abs().lt("0.005"),
      );
    return (
      isSplit ||
      (!(leg.price !== undefined && gains === false) &&
        isElsewhere &&
        added.every((to) => !isSameCost(to.lot, lot)))
    );
  }

  if (isTraded(one) && gains !== false) return true;
  // More of a short is one lot more, at any cost.
  if (isShort) return false;
  if (lot.date < entry.date) return true;
  if (leg.price !== undefined) return isTraded(one) && isElsewhere;
  if (gains) return false;
  const isLotsAlone = entry.postings.every(
    ({ account, cost }) => cost && rootOf(account) === roots.assets,
  );
  if (
    entry.postings.every(({ price }) => !price) &&
    (keepsDate(sent) || (isLotsAlone && isElsewhere))
  ) {
    return true;
  }
  const received = legsOf(entry).filter(
    (to) =>
      to.units.gt(0) &&
      [roots.assets, roots.liabilities].includes(rootOf(to.account)),
  );
  return (
    received.length > 0 &&
    received.every(({ posting, currency }) =>
      atCost.some(
        (to) =>
          to.leg.posting === posting &&
          currency === leg.currency &&
          isSameCost(to.lot, lot),
      ),
    )
  );
}

/** Which of the `lacking` postings of an entry give up a lot, and open no short. */
export function unheldLots(
  lacking: readonly AtCost[],
  sent: Sent,
  around: LedgerAround,
): AtCost[] {
  // An opening or a conversion may bring a short in from other books.
  if (postsTo(around.roots.equity, sent)) return [];
  return lacking.filter(
    (one) =>
      // What undoes a cover opens its short again.
      !around.holdingOf(one.leg)!.covered.has(one.lot.cost) &&
      namesLot(one, sent, around) &&
      // A short may be opened in the place of another.
      !(
        closesShort(one, sent, around) &&
        keepsGainOut(one, sent, around) &&
        !isHeld(one, around)
      ),
  );
}

/**
 * Whether one of the {@link unheldLots} of an entry that the ledger has opened
 * a short all the same: in the place of another, or sold for money at no gain
 * with the day of the trade in its lot. What closes it is a cover.
 */
export const isShortStill = (
  one: AtCost,
  sent: Sent,
  around: LedgerAround,
): boolean =>
  !isHeld(one, around) &&
  (closesShort(one, sent, around) ||
    (keepsGainOut(one, sent, around) && isForMoney(one, sent, around)));
