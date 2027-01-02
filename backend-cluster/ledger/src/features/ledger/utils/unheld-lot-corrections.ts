import type { PostingJson } from "@rustledger/wasm";
import { costText, keyOf, type Lot } from "./lot-holding";
import { listed, sumOf, textOf, worthOf, type Leg } from "./lot-legs";
import {
  isForMoney,
  isGiven,
  isSameCost,
  isTraded,
  lotsOf,
  postsTo,
  type AtCost,
  type Held,
  type LedgerAround,
  type Sent,
} from "./unheld-lots";

/** How to send what {@link unheldLots} finds, and what its error says. */

/** What is sent in the place of a posting: `lots`, from or to `account`. */
export interface Told {
  account: string;
  currency: string;
  lots: Lot[];
}

/** What a message needs of an entry and its ledger besides its postings. */
interface Reader {
  /** The entry, where a write took its lot and left it as it was. */
  stranded: string | undefined;
  /**
   * Whether that write adds an entry that gives up the units of a posting: it
   * may be the same trade again.
   */
  isTakenByAdd: (leg: Leg) => boolean;
  /** Whether the cost of a posting names a date. */
  statesDate: (leg: Leg) => boolean;
  /** Whether the price of a posting is a total (`@@`). */
  isTotal: (leg: Leg) => boolean;
  /** The first day that brings such a lot into the account after the entry. */
  comesInOn: (one: AtCost) => string | undefined;
  /** What the posting with no amount is to get, once `legs` sell their lots. */
  amountOfBlank: (legs: readonly AtCost[]) => string | undefined;
  /** The account to book a gain to. */
  gainsAccount: () => string;
}

export interface Correction {
  /** The first of the postings that are wrong. */
  leg: Leg;
  /** What is booked for the postings that are sent another way, or left out. */
  told: Map<PostingJson, Told | undefined>;
  /** The postings to send. */
  forms: string[];
  /** What is wrong, and how to send it. */
  message: (isFirst: boolean) => string;
}

/** What an entry does with units of one commodity that it does not hold. */
interface Deed {
  /** The postings that give them up, all from one account. */
  group: readonly AtCost[];
  /** A split or a return of capital replaces units in their own account. */
  kind: "sale" | "move" | "replace" | "use";
  /** The postings that take the units in, or what stands for them. */
  takers: readonly AtCost[];
  /** What the entry gives up of the same that the account does hold. */
  besides: readonly AtCost[];
}

/** A posting, and what is sent in its place. */
interface Sending {
  from: AtCost;
  to: Told;
  /** Its cost, where it is not that of the lots. */
  cost?: string;
}

/** Whether `its` is the lot that a posting booked at `lot` names. */
type Names = (its: Lot, lot: Lot) => boolean;

function deedOf(
  group: readonly AtCost[],
  sent: Sent,
  around: LedgerAround,
): Deed {
  const { entry, atCost } = sent;
  const { leg } = group[0]!;
  const isPriced = group.some((one) => one.leg.price !== undefined);
  const isHeld = around.holdingOf(leg)!.long.gt(0);
  const besides = atCost.filter(
    (one) =>
      isHeld &&
      isGiven(one) &&
      keyOf(one.leg) === keyOf(leg) &&
      !group.includes(one),
  );
  const isOfDate = (all: readonly AtCost[], { lot }: AtCost) =>
    all.some((one) => one.lot.date === lot.date);
  // What closes a short stands for none of the units.
  const into = atCost.filter(
    (one) => !isGiven(one) && !around.holdingOf(one.leg)?.isShort,
  );
  const arrivals = into.filter((one) => one.leg.currency === leg.currency);
  const back = into
    .filter((one) => one.leg.account === leg.account)
    // What the account does hold has its own new units.
    .filter((one) => !isOfDate(besides, one) || isOfDate(group, one));
  const isSwapped =
    !isPriced &&
    arrivals.length === 0 &&
    back.length > 0 &&
    (into.some(({ lot }) => lot.date < entry.date) ||
      entry.postings.every(({ cost }) => cost));
  if (isSwapped || arrivals.some((one) => back.includes(one))) {
    return { group, kind: "replace", takers: back, besides };
  }
  if (isPriced || isForMoney(group[0]!, sent, around)) {
    return { group, kind: "sale", takers: [], besides };
  }
  // Units that come in at another cost are bought, or restated.
  const takers = arrivals.filter((to) =>
    group.some((from) => isSameCost(from.lot, to.lot)),
  );
  return { group, kind: takers.length > 0 ? "move" : "use", takers, besides };
}

/** How `group` takes its units from the accounts `from`; undefined if none can. */
function takenFrom(
  group: readonly AtCost[],
  currency: string,
  from: readonly Held[],
  names: Names,
  { methodOf }: LedgerAround,
): Told[] | undefined {
  const left = from.map(({ account, holding }) => ({
    account,
    holding: holding.copy(),
  }));
  const told = group.flatMap(({ leg, lot }): Told[] => {
    const mayTake = (its: Lot) => its.units.gt(0) && names(its, lot);
    const held = left.find((one) =>
      sumOf(
        lotsOf(one)
          .filter(mayTake)
          .map(({ units }) => units),
      ).gte(leg.units.abs()),
    );
    if (!held) return [];
    const { account, holding } = held;
    const lots = holding.take(leg.units, methodOf(account), mayTake);
    return [{ account, currency, lots }];
  });
  return told.length === group.length ? told : undefined;
}

/**
 * The postings that go with those that give up `told`: a transfer takes the
 * lots in with their dates, and a split is in the account that holds them.
 */
function sendingsOf(
  { group, kind, takers }: Deed,
  told: readonly Told[],
  { statesDate }: Reader,
): Sending[] {
  const { account: giver, currency: commodity } = group[0]!.leg;
  const { account: home, currency } = told[0]!;
  const taken = told.flatMap(({ lots }) => lots);
  const given = group.map((from, at) => ({ from, to: told[at]! }));
  if (kind === "replace") {
    const [day, ...days] = new Set(taken.map(({ date }) => date));
    const isSold = group.some(({ leg }) => leg.price !== undefined);
    const back = takers.map((from): Sending => {
      const { leg, lot } = from;
      const isOwn = leg.currency === commodity;
      const isDated = statesDate(leg);
      // Units that are not sold keep the day they were bought.
      const keeps = isOwn && !isSold && !isDated && days.length === 0;
      const date = keeps ? day! : lot.date;
      return {
        from,
        to: {
          account: home,
          currency: isOwn ? currency : leg.currency,
          lots: [{ ...lot, date, cost: costText({ ...lot, date }) }],
        },
        cost: costText({
          ...lot,
          date: keeps || isDated ? date : undefined,
        }),
      };
    });
    return [...given, ...back];
  }
  const need = sumOf(taken.map(({ units }) => units)).abs();
  if (!sumOf(takers.map(({ leg }) => leg.units)).eq(need)) return given;
  // The account that takes the units has them: the transfer goes the other way.
  const isBack = takers.every(({ leg }) => leg.account === home);
  const left = taken.map((its) => ({ ...its, units: its.units.abs() }));
  const arrivals = takers.map((from): Sending => {
    let { units } = from.leg;
    const lots = left.flatMap((its) => {
      const part = its.units.lt(units) ? its.units : units;
      units = units.minus(part);
      its.units = its.units.minus(part);
      return part.isZero() ? [] : { ...its, units: part };
    });
    const account = isBack ? giver : from.leg.account;
    return { from, to: { account, currency, lots } };
  });
  return [...given, ...arrivals];
}

/** More lots of an account than this are counted in a message. */
const LOTS_LISTED = 3;

/** What to send, by what the entry does with the units. */
const HOW = {
  sale: "To sell from there, send ",
  use: "To take the units from there, send ",
  move: "To move the units from there, name the lot in each posting: ",
  back: "For a transfer the other way, send ",
  replace: "To record it there, name that account in each posting: ",
};

/**
 * How to send the postings `group` of an entry, which give up units of one
 * commodity that their account does not hold: from the account that has the lot
 * they name, one at its cost, or any. Where no account has the commodity, it
 * may be mistyped for another that the account has such a lot of.
 */
function correctionOf(
  group: readonly AtCost[],
  sent: Sent,
  around: LedgerAround,
  read: Reader,
): Correction {
  const { roots, methodOf, holders } = around;
  const { leg, lot } = group[0]!;
  const { account: giver, currency: commodity } = leg;
  const { date } = sent.entry;
  const deed = deedOf(group, sent, around);
  const { kind, takers, besides } = deed;

  const isNamed: Names = (its, asked) =>
    isSameCost(its, asked) &&
    (asked.date === date || asked.date === its.date) &&
    (!asked.label || asked.label === its.label);
  const having = holders
    .get(commodity)!
    .filter(({ account, holding }) => account !== giver && holding.long.gt(0))
    .sort((a, b) => (a.account < b.account ? -1 : 1));
  const takes = ({ account }: Held) =>
    kind === "move" && takers.some((one) => one.leg.account === account);
  const giving = having.filter((held) => !takes(held));
  const ways = [...giving, ...having.filter(takes)].map((held) => [held]);
  if (kind !== "replace") ways.push(giving);
  // Another lot is meant only where no account has one at the cost named: too
  // few units of it are a wrong number.
  const isKnown = having
    .flatMap(lotsOf)
    .some(
      (its) => its.units.gt(0) && group.some((one) => isSameCost(its, one.lot)),
    );
  const isAny: Names = (its, asked) =>
    !read.stranded && !isKnown && its.currency === asked.currency;
  let told: Told[] | undefined;
  for (const names of [isNamed, isSameCost, isAny]) {
    for (const from of ways) {
      told ??= takenFrom(group, commodity, from, names, around);
    }
  }
  const recosted = group.find((one, at) =>
    told?.[at]!.lots.some((its) => !isSameCost(its, one.lot)),
  );
  // What stands for the units costs what they did, so it would change too.
  if (recosted && kind === "replace") told = undefined;
  for (const [currency, all] of having.length === 0 ? holders : []) {
    const own = all.filter((held) => held.account === giver);
    told ??= takenFrom(group, currency, own, isNamed, around);
  }

  // The write has put the units where the entry it stranded moves them.
  const isDone =
    read.stranded !== undefined &&
    having.some((held) => takes(held) && held.account === told?.[0]!.account);
  const sendings = told && !isDone ? sendingsOf(deed, told, read) : [];
  const formOf = (
    { leg: from }: AtCost,
    to: Omit<Told, "lots">,
    units: Lot["units"],
    cost: string,
  ) => {
    const at = { ...from, ...to, units };
    if (!read.isTotal(from) || !units.eq(from.units)) return textOf(at, cost);
    const { number, currency } = worthOf(from);
    const total = `${number.abs().dp(10).toFixed()} ${currency}`;
    return `${textOf({ ...at, price: undefined }, cost)} @@ ${total}`;
  };
  const forms = sendings.flatMap(({ from, to, cost }) =>
    to.lots.map((its) => {
      // An average has no lot to name.
      const named = methodOf(to.account) === "AVERAGE" ? "" : its.cost;
      return formOf(from, to, its.units, cost ?? named);
    }),
  );

  /** An account, and its lots, those that the posting names first. */
  const say = ({ account, holding }: Held, currency = commodity) => {
    const isAverage = methodOf(account) === "AVERAGE";
    const lots = lotsOf({ account, holding })
      .filter(({ units }) => units.gt(0))
      .sort((a, b) => Number(isNamed(b, lot)) - Number(isNamed(a, lot)));
    const shown = lots
      .slice(0, LOTS_LISTED)
      .map((its) => `${its.units.toFixed()} ${currency} {${its.cost}}`);
    const rest = lots.length - shown.length;
    return isAverage
      ? `${account} holds ${holding.long.toFixed()} ${currency} at an average cost`
      : `${account} holds ${shown.join(", ")}${rest > 0 ? ` and ${rest} more lots` : ""}`;
  };

  /** Where the units are, and what to send. */
  const whereFrom = (): string[] => {
    const all = having.map((held) => say(held)).join("; ");
    if (!told && read.stranded) return all ? [all] : [];
    if (!told) {
      if (all) {
        return [
          `${all}. That is not what the entry gives up, so check the number and the cost`,
        ];
      }
      const brought = group
        .filter((one) => one.lot.date < date)
        .map((one) =>
          textOf(
            { ...one.leg, units: one.leg.units.abs(), price: undefined },
            one.lot.cost,
          ),
        );
      return [
        `No account holds ${commodity} at cost, so check the commodity`,
        `If ${giver} did hold it, record first what brought it there${brought.length > 0 ? `, such as ${listed(brought)}` : ""}`,
      ];
    }
    const [{ account: home, currency }] = told as [Told];
    if (currency !== commodity) {
      const own = holders.get(currency)!.find((its) => its.account === giver)!;
      return [
        `No account holds ${commodity} at cost. ${say(own, currency)}: if that is what was meant, send ${listed(forms)}`,
      ];
    }
    if (told.some(({ account }) => account !== home)) {
      return [`${all}. Name the account that holds each lot: ${listed(forms)}`];
    }
    const held = having.find(({ account }) => account === home)!;
    if (isDone) return [`${say(held)}, so that entry has nothing to move`];
    const others = having
      .filter((one) => one !== held && !takes(one))
      .filter((one) => takenFrom(group, commodity, [one], isNamed, around))
      .map(({ account }) => account);
    const isShared = kind === "move" && sendings.length === group.length;
    return [
      say(held),
      ...(recosted
        ? [
            `No lot there costs ${recosted.lot.perUnit.toFixed()} ${recosted.lot.currency}`,
          ]
        : []),
      HOW[takes(held) ? "back" : kind] + listed(forms),
      ...(isShared
        ? ["Give the postings that take the units that cost and date too"]
        : []),
      ...(others.length > 0
        ? [`${others.join(" and ")} could give it up too`]
        : []),
    ];
  };

  /** What the rest of a sale needs, once it names its lot. */
  const withGain = (): string[] => {
    const paid = read.amountOfBlank(group);
    const isGain =
      recosted !== undefined ||
      (postsTo(roots.income, sent) === false && group.some(isTraded));
    return [
      ...(paid ? [paid] : []),
      ...(isGain
        ? [
            `Book the gain to ${read.gainsAccount()}, as the one posting with no amount`,
          ]
        : []),
    ];
  };

  const costOf = ({ leg: from, lot: its }: AtCost) =>
    costText({ ...its, date: read.statesDate(from) ? its.date : undefined });
  const posted = group
    .map((one) => formOf(one, one.leg, one.leg.units, costOf(one)))
    .join(" and ");
  const isMany = group.length > 1;
  const need = sumOf(group.map((one) => one.leg.units)).abs();

  const isTakenByAdd = read.isTakenByAdd(leg);
  const ifTwice = "If both record the same, leave the new one out";

  /** What became of the lot that a write took from the entry, and what to do. */
  const whereGone = (isFirst: boolean): string[] => {
    // What an added entry takes is gone for good: a purchase below it covers
    // the short, and is booked at the lot too.
    const day = isTakenByAdd ? undefined : read.comesInOn(group[0]!);
    if (day === date) {
      return [
        `${giver} takes that lot in on the same day, but further down, and Beancount books a day in the order of its lines. Keep that entry below it`,
      ];
    }
    if (!told) {
      return [
        ...whereFrom(),
        ...(day ? [`${giver} would take that lot in only on ${day}`] : []),
        ...(isFirst
          ? [
              isTakenByAdd
                ? `${ifTwice}. Otherwise correct or delete that entry first`
                : "Leave the lot as it was, or correct or delete that entry first",
            ]
          : []),
      ];
    }
    const lead =
      isTakenByAdd && isDone
        ? `${ifTwice}. Otherwise`
        : "That entry has to change too:";
    return [
      ...whereFrom(),
      ...(isFirst
        ? [
            `${lead} send this write with allowInvalid and ${isDone ? "delete that entry next" : "correct that entry next, or delete that entry first and add it again after"}`,
          ]
        : []),
    ];
  };

  const message = (isFirst: boolean): string => {
    const short = `Beancount would open a short of ${need.toFixed()} ${commodity} there instead`;
    if (read.stranded) {
      return [
        `This write ${isFirst ? "takes" : "also takes"} the lot from under ${read.stranded}: ${posted} ${isMany ? "give" : "gives"} up what ${giver} would not hold then`,
        ...(isFirst ? [short] : []),
        ...whereGone(isFirst),
      ].join(". ");
    }
    const lacks = `${posted} ${isMany ? "give up lots" : "gives up a lot"} that ${giver} does not hold`;
    const advice = [
      ...whereFrom(),
      ...(told && kind === "sale" ? withGain() : []),
    ];
    if (!isFirst) return `${lacks} either. ${advice.join(". ")}`;

    const spent = sumOf(besides.map((one) => one.leg.units)).abs();
    const day = read.comesInOn(group[0]!);
    const isOther = told !== undefined && told[0]!.currency !== commodity;
    const mayBeShort =
      kind === "sale" && !isMany && !isOther && !day && spent.isZero();
    return [
      `${lacks}: it has no ${spent.isZero() ? "" : "more "}${commodity} at cost on ${date}${spent.isZero() ? "" : ` than the ${spent.toFixed()} that the entry gives up besides`}`,
      short,
      ...advice,
      ...(day
        ? [`${giver} takes that lot in only on ${day}, so check the date`]
        : told && !isOther
          ? [`If ${giver} had it by then, record first how it got there`]
          : []),
      ...(mayBeShort
        ? [
            `To open a short on purpose, send ${leg.price ? "its price as its cost" : "its cost with no date"}, with no posting for a gain: \`${textOf(leg, leg.price ?? costText({ ...lot, date: undefined }))}\``,
          ]
        : []),
    ].join(". ");
  };
  // What an entry with no lot left moves on is not there either.
  const isVoid = read.stranded !== undefined && (isDone || !told);
  const instead: Correction["told"] = new Map(
    [...group, ...(isVoid ? takers : [])].map((one) => [
      one.leg.posting,
      undefined,
    ]),
  );
  for (const { from, to } of sendings) instead.set(from.leg.posting, to);
  return { leg, told: instead, forms, message };
}

/** How to send the {@link unheldLots} of an entry, by account and commodity. */
export const correctionsOf = (
  unheld: readonly AtCost[],
  sent: Sent,
  around: LedgerAround,
  read: Reader,
): Correction[] =>
  [...Map.groupBy(unheld, ({ leg }) => keyOf(leg)).values()].map((group) =>
    correctionOf(group, sent, around, read),
  );
