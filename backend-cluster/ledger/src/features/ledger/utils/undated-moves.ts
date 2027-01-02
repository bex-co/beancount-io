import BigNumber from "bignumber.js";
import type { ReportAccounts } from "@/foundation/rustledger";
import {
  legsOf,
  listed,
  rootOf,
  sumOf,
  textOf,
  type Leg,
  type Transaction,
} from "./lot-legs";

/**
 * Lots that an entry moves and dates anew (w31-routine/799).
 *
 * A transfer between brokers, a split and a return of capital keep the day the
 * units were bought. Beancount dates a lot whose cost names no date on the day
 * of its entry, and calls that valid: after `-10 ACME {100 USD}` and
 * `10 ACME {100 USD}`, every sale counts the time held from the move. `bea`
 * refuses such a posting in the entries it writes (`lot_moves.py`), and so do
 * the entry writes here, by a shorter form of its rule. Where the units may
 * have been bought that day, the entry is left alone.
 */
export const UNDATED_LOT_CODE = "UNDATED_LOT";

/** Units of one lot, without their sign. */
export interface MovedLot {
  units: BigNumber;
  perUnit: BigNumber;
  /** The currency of its cost. */
  currency: string;
  date: string;
  label: string | undefined;
}

/** A posting that takes units in at a cost. */
export interface Arrival extends Omit<MovedLot, "date"> {
  leg: Leg;
  /** The date its cost states. */
  date: string | undefined;
}

/** A posting that leaves the date of the lots it takes in out. */
interface UndatedMove {
  leg: Leg;
  /** What it takes in, with the day each lot was bought. */
  lots: MovedLot[];
  /** What it lacks, and the postings to send in its place. */
  message: (isFirst: boolean) => string;
}

/** How the units that arrive come out of the lots that leave. */
interface Reading {
  parts: Map<Arrival, MovedLot[]>;
  /** Whether each posting costs what its lots did: a transfer or a split. */
  fits: boolean;
  /** Whether as many units arrive as leave. */
  even: boolean;
  /** How far the costs are from those of the lots. */
  strain: BigNumber;
}

/** Quotients that do not end are compared, so they need more digits than one. */
const Exact = BigNumber.clone({ DECIMAL_PLACES: 40 });

/** What a cost may miss by for the digits Beancount and this check keep. */
const NOISE = new BigNumber("1e-12");

const worthOf = ({ units, perUnit }: Pick<MovedLot, "units" | "perUnit">) =>
  units.times(perUnit);

const unitsIn = (all: readonly Pick<MovedLot, "units">[]) =>
  sumOf(all.map(({ units }) => units));

const costOf = (all: readonly Pick<MovedLot, "units" | "perUnit">[]) =>
  sumOf(all.map(worthOf));

/** What `arrival` cost in all, where its cost states that: `{{1000 USD}}`. */
function totalOf({ leg }: Arrival): string | undefined {
  const number = leg.posting.cost?.number;
  return number && "total" in number ? number.total : undefined;
}

/** How far the cost of `arrival` may be off, as its last digit is rounded. */
function roundingOf(arrival: Arrival): BigNumber {
  const { units, perUnit } = arrival;
  const total = totalOf(arrival);
  const places = new BigNumber(total ?? perUnit).decimalPlaces() ?? 0;
  const noise = worthOf({ units, perUnit }).times(NOISE);
  // `{100 USD}` is no rounded cost: one that is has its cents.
  if (places < 2) return noise;
  const digit = new BigNumber(1).shiftedBy(-places);
  return (total ? digit : digit.times(units)).plus(noise);
}

/**
 * Hand the units of `lots` out to `arrivals`, each of which stands for its
 * units divided by `ratio`. A posting takes the lot that its date names, then
 * one at its cost, and what is left goes out by cost. Where the entry changes
 * the costs, as a return of capital does, they name no lot, and only their
 * order is kept. Of lots that tell no other way, the one that leaves first goes
 * to the posting that comes first.
 */
function handOut(
  arrivals: readonly Arrival[],
  lots: readonly MovedLot[],
  ratio: BigNumber,
): Reading {
  const byCost = <T extends Pick<MovedLot, "perUnit">>(all: readonly T[]) =>
    [...all].sort((a, b) => a.perUnit.comparedTo(b.perUnit) ?? 0);
  const held = byCost(lots).map((lot) => ({ lot, left: lot.units }));
  const taking = byCost(arrivals).map((arrival) => {
    const stands = new Exact(arrival.units).div(ratio);
    return { arrival, stands, left: stands, taken: [] as MovedLot[] };
  });

  const even = unitsIn(arrivals).eq(unitsIn(lots));
  const changesCosts =
    (even || !ratio.eq(1)) &&
    costOf(arrivals)
      .minus(costOf(lots))
      .abs()
      .gt(sumOf(arrivals.map(roundingOf)));
  const offBy = (arrival: Arrival, lot: MovedLot) =>
    arrival.perUnit.times(ratio).minus(lot.perUnit).abs();
  const isDated = (arrival: Arrival, lot: MovedLot) =>
    arrival.date === lot.date;
  const isPriced = (arrival: Arrival, lot: MovedLot) =>
    !changesCosts &&
    arrival.currency === lot.currency &&
    offBy(arrival, lot)
      .times(arrival.units)
      .lte(roundingOf(arrival).times(ratio));
  for (const names of [
    (arrival: Arrival, lot: MovedLot) =>
      isDated(arrival, lot) && isPriced(arrival, lot),
    isDated,
    isPriced,
    () => true,
  ]) {
    for (const to of taking) {
      // The units of a split are rounded, and leave slivers of a lot.
      const sliver = ratio.eq(1) ? 0 : to.stands.times("1e-6");
      const rank = (from: (typeof held)[number]) =>
        [
          changesCosts || offBy(to.arrival, from.lot).gt(NOISE) ? 1 : 0,
          from.lot.perUnit,
          from.left.minus(to.left).abs().lte(sliver) ? 0 : 1,
        ].map((by) => new BigNumber(by));
      const from = held
        .filter(({ lot }) => names(to.arrival, lot))
        .map((each) => ({ each, by: rank(each) }))
        .sort((a, b) =>
          a.by.reduce((order, by, at) => order || by.comparedTo(b.by[at]!)!, 0),
        );
      for (const { each } of from) {
        const units = BigNumber.min(to.left, each.left);
        if (units.lte(sliver)) continue;
        to.taken.push({ ...each.lot, units });
        to.left = to.left.minus(units);
        each.left = each.left.minus(units);
      }
    }
  }

  const read = taking.map(({ arrival, stands, taken }) => {
    const off = worthOf(arrival).minus(costOf(taken)).abs();
    return {
      fits:
        taken.every(({ currency }) => currency === arrival.currency) &&
        off.lte(roundingOf(arrival)),
      strain: off.times(off).div(stands),
    };
  });
  return {
    parts: new Map(taking.map(({ arrival, taken }) => [arrival, taken])),
    fits: read.every(({ fits }) => fits),
    even,
    strain: sumOf(read.map(({ strain }) => strain)),
  };
}

/** More postings with no date than this are not tried in every combination. */
const COMBINED = 8;
/** Of the readings that could hold, only the nearest by cost are worked out. */
const READINGS = 20;

/**
 * The sets of `undated` that an entry may have bought beside what it moves,
 * the smallest first: of readings that are as good, the one with the fewest.
 */
function purchasesOf(undated: readonly Arrival[]): Arrival[][] {
  if (undated.length > COMBINED) {
    return [[], ...undated.map((one) => [one]), [...undated]];
  }
  return undated
    .reduce<Arrival[][]>(
      (sets, one) => [...sets, ...sets.map((set) => [...set, one])],
      [[]],
    )
    .sort((a, b) => a.length - b.length);
}

/**
 * Which of `arrivals` take in the units of `lots`, and which lots each does;
 * undefined where it is none of them. The others were bought beside the move.
 * Best is a reading in which every posting costs what its lots did, then one
 * in which as many units arrive as leave, then the nearest by cost. A cost
 * above that of the lots is a purchase, and so is a posting with no date
 * beside dated ones that take the units.
 */
function readMove(
  arrivals: readonly Arrival[],
  lots: readonly MovedLot[],
): Reading | undefined {
  const given = unitsIn(lots);
  const cost = costOf(lots);
  const read = (taking: readonly Arrival[]): Reading => {
    const units = unitsIn(taking);
    const split = handOut(taking, lots, new Exact(units).div(given));
    if (split.fits || units.gte(given)) return split;
    // A fee in the units, or a gift beside the move: fewer arrive.
    const rest = handOut(taking, lots, new Exact(1));
    return rest.fits ? rest : split;
  };
  const whole = read(arrivals);
  if (whole.fits) return whole;

  // The last one first: a purchase is mostly listed below the move.
  const undated = arrivals.filter(({ date }) => date === undefined).reverse();
  const ways = purchasesOf(undated)
    .map((bought) => arrivals.filter((arrival) => !bought.includes(arrival)))
    .filter((taking) => taking.length > 0)
    .map((taking) => ({ taking, over: costOf(taking).minus(cost) }))
    .sort((a, b) => a.over.abs().comparedTo(b.over.abs()) ?? 0);
  const nearest = (of: typeof ways): Reading | undefined =>
    of
      .slice(0, READINGS)
      .map(({ taking }) => read(taking))
      .sort(
        (a, b) =>
          Number(b.fits) - Number(a.fits) ||
          Number(b.even) - Number(a.even) ||
          (a.strain.comparedTo(b.strain) ?? 0),
      )[0];
  const clear = nearest(
    ways.filter(
      ({ taking, over }) =>
        unitsIn(taking).eq(given) ||
        over.abs().lte(sumOf(taking.map(roundingOf))),
    ),
  );
  if (clear?.fits || clear?.even) return clear;
  if (undated.length < arrivals.length) return undefined;
  return nearest(ways.filter(({ over }) => !over.isPositive()));
}

/** What a posting with no cost weighs, and in which currency. */
function weightOf({ posting, units, currency }: Leg) {
  const { price } = posting;
  return price?.number && price.currency
    ? { number: units.times(price.number), currency: price.currency }
    : { number: units, currency };
}

/** Whether `lots`, which a posting gives up, are an expense at their cost. */
const isSpent = (
  entry: Transaction,
  lots: readonly MovedLot[],
  expenses: string,
): boolean =>
  legsOf(entry).some(
    ({ posting, account, units, currency }) =>
      !posting.cost &&
      rootOf(account) === expenses &&
      currency === lots[0]!.currency &&
      units.minus(costOf(lots)).abs().lte("0.005"),
  );

/**
 * Whether an entry sells `lots` and buys units back (`taking`): an income
 * account takes what the lots gained by the new cost, or an expense account
 * what they lost. It takes at least half, as the sale may be at another price,
 * or net of a fee. A dividend, a fee, and cash paid back are less, or go the
 * other way, and a dividend that pays for units `bought` is none of it.
 */
function isSold(
  entry: Transaction,
  lots: readonly MovedLot[],
  taking: readonly Arrival[],
  bought: readonly Arrival[],
  { income, expenses }: ReportAccounts["roots"],
): boolean {
  const { currency } = lots[0]!;
  const gains = (...roots: string[]) =>
    legsOf(entry)
      .filter(
        ({ posting, account }) =>
          !posting.cost && roots.includes(rootOf(account)),
      )
      .map(weightOf)
      .filter(
        ({ number }) =>
          !bought.some((paid) =>
            worthOf(paid).minus(number.abs()).abs().lt("0.01"),
          ),
      );
  if ([...lots, ...taking].some((each) => each.currency !== currency)) {
    return gains(income).some(({ number }) => !number.isZero());
  }
  const gained = new Exact(costOf(taking))
    .times(unitsIn(lots))
    .div(unitsIn(taking))
    .minus(costOf(lots))
    .times(taking[0]!.leg.units.s!);
  return [[income], [income, expenses]].some((roots) => {
    const booked = sumOf(
      gains(...roots)
        .filter((gain) => gain.currency === currency)
        .map(({ number }) => number.negated()),
    );
    return !gained.isZero() && new Exact(booked).div(gained).gte(0.5);
  });
}

/**
 * The lots that `arrival` is, where it takes `parts` of those that left: one
 * for each date, at the cost stated. Where that is an average of several lots
 * (`fits`), each has its own cost instead, if that can be written.
 */
function asArrived(
  arrival: Arrival,
  parts: readonly MovedLot[],
  fits: boolean,
): MovedLot[] {
  const { units, perUnit, currency } = arrival;
  const old = unitsIn(parts);
  const own = parts.map((part) => ({
    ...part,
    label: arrival.label ?? part.label,
    perUnit: old.eq(units)
      ? part.perUnit
      : new Exact(part.perUnit).times(old).div(units),
  }));
  const dayOf = ({ date, label }: MovedLot) => `${date} ${label ?? ""}`;
  const days = Map.groupBy(own, dayOf);
  const keepsCosts =
    days.size > 1 &&
    fits &&
    (old.eq(units) ||
      totalOf(arrival) !== undefined ||
      own.every((lot) => lot.perUnit.decimalPlaces()! <= 10));
  const lots = keepsCosts
    ? Map.groupBy(own, (lot) => `${dayOf(lot)} ${lot.perUnit.toFixed()}`)
    : days;
  const places = Math.max(units.decimalPlaces() ?? 0, 6);
  let left = units;
  return [...lots.values()]
    .sort(([a], [b]) => (a!.date < b!.date ? -1 : Number(a!.date > b!.date)))
    .map((alike, at) => {
      const share =
        at === lots.size - 1
          ? left
          : new Exact(unitsIn(alike)).times(units).div(old).dp(places);
      left = left.minus(share);
      const [lot] = alike;
      return {
        ...lot!,
        units: share,
        ...(!keepsCosts && { perUnit, currency }),
      };
    });
}

/**
 * The cost of `lot`, which `arrival` is or takes in, as text: per unit as it is
 * typed, and in total where the cost per unit is a quotient that does not end.
 */
function costText(
  { units, perUnit, currency, label }: Omit<MovedLot, "date">,
  arrival: Arrival,
  date?: string,
): string {
  const isTyped = perUnit.eq(arrival.perUnit) && !totalOf(arrival);
  const inTotal = !isTyped && perUnit.decimalPlaces()! > 12;
  const text = [
    `${(inTotal ? units.times(perUnit).dp(10) : perUnit).toFixed()} ${currency}`,
    ...(date ? [date] : []),
    ...(label ? [JSON.stringify(label)] : []),
  ].join(", ");
  return inTotal ? `{${text}}` : text;
}

/**
 * The postings of `entry` that take in units it moves, at a cost with no date.
 * `given` holds the lots that each posting gives up with no price, and
 * `arrivals` the postings that take units of the commodity in.
 */
export function undatedMoves(
  entry: Transaction,
  given: readonly MovedLot[][],
  arrivals: readonly Arrival[],
  roots: ReportAccounts["roots"],
): UndatedMove[] {
  if (given.length === 0 || arrivals.every(({ date }) => date)) return [];
  let lots = given.flat();
  let reading = readMove(arrivals, lots);
  if (!reading?.fits) {
    lots = given.filter((of) => !isSpent(entry, of, roots.expenses)).flat();
    if (lots.length === 0) return [];
    reading = readMove(arrivals, lots);
    if (!reading) return [];
    const taking = [...reading.parts.keys()];
    const bought = arrivals.filter((arrival) => !taking.includes(arrival));
    if (!reading.fits && isSold(entry, lots, taking, bought, roots)) return [];
  }
  const { parts, fits } = reading;
  return arrivals.flatMap((arrival) => {
    const taken = parts.get(arrival) ?? [];
    // Units bought that day have the date that Beancount gives them.
    if (arrival.date || taken.every(({ date }) => date === entry.date)) {
      return [];
    }
    const { leg } = arrival;
    const kept = asArrived(arrival, taken, fits);
    return { leg, lots: kept, message: messageOf(entry, arrival, kept) };
  });
}

/** What `arrival` lacks, why that matters, and what to send. */
const messageOf =
  ({ date }: Transaction, arrival: Arrival, lots: readonly MovedLot[]) =>
  (isFirst: boolean): string => {
    const { leg } = arrival;
    const forms = lots.map((lot) =>
      textOf(
        { ...leg, units: lot.units.times(leg.units.s!) },
        costText(lot, arrival, lot.date),
      ),
    );
    const undated = `${textOf(leg, costText(arrival, arrival))} states no date`;
    if (!isFirst) {
      return `${undated} either, and would be dated ${date}: ${listed(forms)}`;
    }
    const days = [...new Set(lots.map((lot) => lot.date))];
    const moved =
      days.length > 2
        ? `lots dated ${days[0]} to ${days.at(-1)}, which keep their dates`
        : days.length > 1
          ? `lots dated ${days.join(" and ")}, which keep their dates`
          : `a lot dated ${days[0]}, which keeps its date`;
    const how =
      forms.length > 1
        ? "Give each as the `date` of the `cost` of a posting of its own"
        : "Give it as the `date` of the `cost`";
    return [
      `${undated}, so Beancount would date the lot ${date}, the day of the entry, and a sale would count the time held from then`,
      `The entry moves ${moved}`,
      `${how}: ${listed(forms)}`,
      `For a new lot, give ${date}`,
    ].join(". ");
  };
