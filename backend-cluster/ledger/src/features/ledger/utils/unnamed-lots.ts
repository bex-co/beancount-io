import BigNumber from "bignumber.js";
import type { FileMap, PostingJson } from "@rustledger/wasm";
import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import {
  defaultBookingMethod,
  deriveReportAccounts,
  getDirectiveSourceLocation,
  isGeneratedDirective,
  isUnbookedDirective,
  type LedgerSnapshot,
  type ReplacedSourceRange,
  type ReportAccounts,
} from "@/foundation/rustledger";
import {
  indexBlocks,
  transactionPostings,
} from "@/foundation/rustledger/block-index";
import { getPostingSourceLine } from "@/foundation/rustledger/plugins/provenance";
import { postingAmounts } from "@/foundation/rustledger/posting-syntax-errors";
import { costText, Holding, keyOf, lotOf, type Lot } from "./lot-holding";
import {
  isAtOwnCost,
  legsOf,
  listed,
  rootOf,
  sumOf,
  textOf,
  type Leg,
  type Transaction,
} from "./lot-legs";
import { lackKey, strandedBy, type Lack } from "./stranded-lots";
import { isNamed, isNamedForGains } from "./trade-accounts";
import {
  undatedMoves,
  UNDATED_LOT_CODE,
  type Arrival,
  type MovedLot,
} from "./undated-moves";
import {
  amountOfBlank,
  settledBy,
  untakenGain,
  UNTAKEN_GAIN_CODE,
  type Blank,
  type Costed,
} from "./untaken-gains";
import {
  correctionsOf,
  type Correction as UnheldCorrection,
  type Told,
} from "./unheld-lot-corrections";
import {
  isSameCost,
  isShortStill,
  isTold,
  lackingIn,
  unheldLots,
  UNHELD_LOT_CODE,
  type AtCost,
  type LedgerAround,
  type Sent,
} from "./unheld-lots";
import {
  notHad,
  parsePlaced,
  parseUnplaced,
  startsIn,
  type EntryError,
  type LedgerFiles,
  type ReplacedEntries,
} from "./written-entries";

/**
 * Postings that name no lot, beside lots their account holds at cost
 * (w31-routine/797).
 *
 * Beancount books units with no cost as a position of their own. `-5 ACME @
 * 120 USD` beside a lot of `10 ACME {100 USD}` leaves the lot whole, opens a
 * short of 5 and books no gain, and bean-check calls that valid. The next
 * purchase at cost is then refused for a lot it does not need. `bea` refuses
 * such a posting in the entries it writes (`uncosted_legs.py`), and so do the
 * entry writes here: it is a new error, which `allowInvalid` records.
 *
 * Only the entries a write brings are judged. What a file write holds, and
 * what the ledger already had, stays as its writer left it. The same walk over
 * the lots finds those that an entry moves without their date
 * (`undated-moves.ts`), the sales whose gain no posting takes
 * (`untaken-gains.ts`), the lots given up by an account that does not hold
 * them (`unheld-lots.ts`), and the lots an entry opens or adds to that are
 * dated after it, which `bea` refuses in its writes (`late_lots`). Of the
 * entries that a write leaves alone, it finds those that lose their lot to it
 * (`stranded-lots.ts`).
 */
export const UNNAMED_LOT_CODE = "UNNAMED_LOT";

/** A posting that opens or adds to a lot dated after its own entry. */
export const LATE_LOT_CODE = "LATE_LOT";

/** What a posting is when it names the lots it takes, or its cost. */
interface Correction {
  kind: "sale" | "move" | "use" | "purchase";
  /** What Beancount makes of it as it is. */
  why: string;
  /** How to send it instead, for `forms`. */
  how: string;
  /** The postings to send, none when no lot is left to name. */
  forms: string[];
  /** The units that no lot is left for. */
  missing?: string;
  /** What the posting with no amount gets, once the gain takes its place. */
  paid?: string;
}

/** Whether the cost on a posting's `line` names a date. */
function statesDate(line: string): boolean {
  const [posting] = line.replace(/"(?:[^"\\]|\\[^])*"/gu, "").split(";", 1);
  return /\{[^}]*\d{4}[-/]\d{1,2}[-/]\d/u.test(posting!);
}

/**
 * The correction of `leg`, which closes lots of `holding` and names none:
 * those lots, in the order `method` takes them. They are taken from `holding`.
 */
function closing(
  entry: Transaction,
  leg: Leg,
  holding: Holding,
  method: string,
  roots: ReportAccounts["roots"],
  gainsAccount: string,
): Correction {
  const { account, currency, units } = leg;
  const long = units.isNegative();
  const others = legsOf(entry).filter((other) => !other.posting.cost);
  const takers = (...names: string[]) =>
    others.filter(
      (other) =>
        leg.price === undefined &&
        other.currency === currency &&
        other.units.s !== units.s &&
        names.includes(rootOf(other.account)),
    );
  const arrivals = takers(roots.assets, roots.liabilities, roots.equity);
  const [expense] = takers(roots.expenses);
  const kind = arrivals.length > 0 ? "move" : expense ? "use" : "sale";

  // A cost and a price are in one currency.
  const stated = leg.posting.price?.currency;
  const costs = [...holding.lots.values()].map((lot) => lot.currency);
  const costIn = costs.find((cost) => cost === stated) ?? costs[0] ?? stated;
  const taken = holding.take(
    units,
    method,
    (lot) => costIn === undefined || lot.currency === costIn,
  );
  const paid = sumOf(
    others
      .filter(
        (other) =>
          other.currency === costIn &&
          other.price === undefined &&
          rootOf(other.account) !== roots.income,
      )
      .map((other) => other.units),
  );
  let price = stated === costIn ? leg.price : undefined;
  if (kind === "sale" && !stated && !paid.isZero() && paid.s !== units.s) {
    price = `${paid.div(units).abs().toFixed()} ${costIn}`;
  }
  // An average has no lot to name.
  const costOf = (lot: Lot) => (method === "AVERAGE" ? "" : lot.cost);
  const forms = taken.map((lot) =>
    textOf({ account, units: lot.units, currency, price }, costOf(lot)),
  );

  const loses = {
    sale: "and no gain",
    use: `and ${expense?.account} would have no value in money`,
    move: "and the units would arrive with no cost and no purchase date",
  };
  let how: string;
  if (kind === "move") {
    how = `Give this posting and the one that takes the units the \`cost\` of the lot moved, its date included`;
    const [arrival, ...more] = arrivals;
    if (more.length === 0 && arrival!.units.plus(units).isZero()) {
      for (const lot of taken) {
        const arrived = { ...arrival!, units: lot.units.negated() };
        forms.push(textOf(arrived, costOf(lot)));
      }
    }
  } else if (kind === "use") {
    how = `Give the posting the \`cost\` of the lot used, and leave ${expense!.account} as the one posting with no amount, so that it takes that cost`;
  } else {
    const swapped = entry.postings.some(
      (posting) =>
        posting.price?.currency === currency ||
        posting.cost?.currency === currency,
    );
    how = `Give the posting the \`cost\` of the lot it takes and a price in ${costIn}, ${swapped ? `price what it pays for in ${costIn} too, ` : ""}and book the gain to ${gainsAccount}, as the one posting with no amount`;
  }
  const left = units.minus(sumOf(taken.map((lot) => lot.units))).abs();
  return {
    kind,
    why: `${account} ${long ? "holds" : "is short of"} ${currency} at cost. Beancount would book ${long ? "a short of " : ""}${units.abs().toFixed()} ${currency} beside its lots, which stay ${long ? "whole" : "open"}, ${loses[kind]}`,
    how,
    forms,
    ...(!left.isZero() && {
      missing: `No lot is left for ${left.toFixed()} ${currency}, so check the number, or record the ${long ? "purchase" : "sale"} that is missing first`,
    }),
  };
}

/** The correction of `leg`, which adds to lots at a price and names no cost. */
function adding(leg: Leg): Correction {
  const { account, currency } = leg;
  const long = leg.units.isPositive();
  return {
    kind: "purchase",
    why: `${account} ${long ? "holds" : "is short of"} ${currency} at cost. Beancount would book these units beside its lots with no cost basis, and no ${long ? "sale" : "purchase"} at cost could take them`,
    how: "Send the price as the posting's `cost`",
    forms: [textOf({ ...leg, price: undefined }, leg.price)],
  };
}

/** What a posting lacks, and the postings to send in its place. */
function messageOf(
  leg: Leg,
  { kind, why, how, forms, missing, paid }: Correction,
  isFirst: boolean,
): string {
  const lacks = `${textOf(leg)} names ${kind === "purchase" ? "a price and no cost" : "no lot"}`;
  const correction = forms.length > 0 ? `: ${listed(forms)}` : "";
  // The reason is the same for each: a long import would repeat it.
  return [
    ...(isFirst
      ? [`${lacks}, and ${why}`, ...(correction ? [how + correction] : [])]
      : [`${lacks} either${correction}`]),
    ...(paid ? [paid] : []),
    ...(missing ? [missing] : []),
  ].join(". ");
}

/** An entry as an error names it, by what any edit of its file leaves alone. */
const named = ({ date, narration }: Transaction) =>
  `the entry of ${date}${narration ? ` "${narration}"` : ""}`;

/** What one pass over a ledger's entries found. */
interface Reading {
  found: EntryError[];
  /** The errors of the entries that a write stranded. */
  lost: BeancountErrorPublic[];
  /** What the entries not judged give up where no lot is known to be. */
  lacks: Lack[];
  /** Why an entry finds no lot ({@link refusalKey}), for its error to say. */
  causes: Map<string, string>;
}

const refusalKey = (
  currency: string,
  account: string,
  date: string,
  narration: string,
) => [currency, account, date, narration].join("\u0000");

/** Reads the line that a posting is written on, where its parse says which. */
function lineReader(files: FileMap) {
  const lines = new Map<string, string[]>();
  return (entry: Transaction, { posting }: Leg): string => {
    const file = getDirectiveSourceLocation(entry)?.filename;
    const lineno = getPostingSourceLine(posting);
    if (file === undefined || lineno === undefined) return "";
    if (!lines.has(file)) lines.set(file, (files[file] ?? "").split("\n"));
    return lines.get(file)![lineno - 1] ?? "";
  };
}

/**
 * Reads which posting of an entry has no amount: null where each has one, and
 * undefined where the parse does not place the entry.
 */
function blankReader(files: FileMap) {
  const blocks = indexBlocks(files);
  return (entry: Transaction): Blank | null | undefined => {
    const at = getDirectiveSourceLocation(entry);
    if (at === undefined) return undefined;
    const block = blocks.at(at.filename, at.lineno);
    const blank = (block && transactionPostings(block, postingAmounts))?.find(
      ({ read }) => read.units === undefined && !read.cost,
    );
    if (!blank) return null;
    const { line, read } = blank;
    return {
      account: read.account,
      isFilled: ({ posting }) =>
        posting.account === read.account &&
        !posting.cost &&
        (getPostingSourceLine(posting) ?? line) === line,
    };
  };
}

/**
 * Walk a ledger's entries as Beancount books them, and report the postings of
 * those `judged`.
 *
 * A posting with no cost is held against the lots its account has before its
 * entry. With the other sign it closes them, and has to name them, at a price
 * or not. With their sign and a price it is a purchase, and has to state its
 * cost. Left alone are an account booked `NONE`, which matches no lots, one
 * with no lot of the commodity (a currency exchange, a short opened at a
 * price), and units that the account's other units with no cost cover. Only
 * assets and liabilities hold positions: an expense paid in a currency buys
 * none of it. Dollars at a cost in dollars are no lot, but a slip of their own
 * (`self-prices.ts`): what the account then pays in dollars names none.
 *
 * A posting at a cost is held against the other ones of its entry: one that
 * takes in units the entry moves has to state their date ({@link undatedMoves}).
 * Here too an account booked `NONE` is left alone, and so is one booked
 * `AVERAGE`, whose units have no date. Booking fills the date in, so a parse
 * that places no posting takes the day of the entry for none. One that opens
 * or adds to a lot has to date it on the day of the entry or before, as `bea`
 * asks: a lot's date is the day its units were acquired. One that reduces what
 * its account holds may select a lot by any date.
 *
 * One at a cost and a price is held against all of its entry: where it closes
 * a lot, some posting has to take the gain ({@link untakenGain}). One that
 * gives units up closes a lot, or reads as a short ({@link unheldLots}).
 *
 * The entries not judged are left as they are, but for the postings
 * `stranded`, which are reported with what to send instead. `isAdd` says that
 * those judged are added, and replace none.
 */
function readLots(
  { directives }: LedgerSnapshot,
  { files, entryPoint }: LedgerFiles,
  judged: (entry: Transaction) => boolean,
  stranded: ReadonlySet<PostingJson> = new Set(),
  isAdd = false,
): Reading {
  const source = files[entryPoint];
  const lineOf = lineReader(files);
  const blankOf = blankReader(files);
  const { roots } = deriveReportAccounts({ source, operatingCurrencies: [] });
  const defaultMethod = defaultBookingMethod(source);
  const methods = new Map<string, string>();
  const methodOf = (account: string) => methods.get(account) ?? defaultMethod;
  const found: EntryError[] = [];
  const lost: Reading["lost"] = [];
  const lacks: Lack[] = [];
  const causes: Reading["causes"] = new Map();
  /** What the entries that a write adds give up, by {@link keyOf}. */
  const takenByAdd = new Set<string>();
  const explained = new Set<
    Correction["kind"] | "undated" | "untaken" | "unheld" | "late" | "stranded"
  >();
  /** The open accounts that are named for gains. */
  const gainsAccounts = new Set<string>();
  /** What trades in lots were settled with, each in its currency. */
  const settled = new Set<string>();

  // Only what an account holds at cost somewhere is followed.
  const holdings = new Map<string, Holding>();
  const holders = new Map<string, { account: string; holding: Holding }[]>();
  for (const entry of directives) {
    if (entry.type !== "transaction") continue;
    for (const leg of entry.postings.some(({ cost }) => cost)
      ? legsOf(entry)
      : []) {
      const root = rootOf(leg.account);
      if (!leg.posting.cost || holdings.has(keyOf(leg))) continue;
      if (![roots.assets, roots.liabilities].includes(root)) continue;
      const { account, currency } = leg;
      const holding = new Holding();
      holdings.set(keyOf(leg), holding);
      if (!holders.has(currency)) holders.set(currency, []);
      holders.get(currency)!.push({ account, holding });
    }
  }
  if (holdings.size === 0) return { found, lost, lacks, causes };

  const errorAt = (
    entry: Transaction,
    leg: Leg,
    code: string,
    message: string,
  ): BeancountErrorPublic => {
    const at = getDirectiveSourceLocation(entry);
    return {
      message,
      code,
      severity: "error",
      source: at && {
        filename: at.filename,
        lineno: getPostingSourceLine(leg.posting) ?? at.lineno,
      },
    };
  };
  const fault = (
    entry: Transaction,
    leg: Leg,
    code: string,
    message: string,
  ) => {
    found.push({
      key: [code, keyOf(leg), leg.units.toFixed()].join("\u0000"),
      error: errorAt(entry, leg, code, message),
    });
  };

  /** The postings of an entry at a cost. */
  const atCostOf = (entry: Transaction): AtCost[] =>
    legsOf(entry).flatMap((leg) => {
      const lot = lotOf(leg);
      const isNone = !lot || isAtOwnCost(leg) || leg.units.isZero();
      return isNone ? [] : [{ leg, lot }];
    });

  /** The same, before the entry is booked. */
  const costedOf = (entry: Transaction): Costed[] => {
    const atCost = atCostOf(entry);
    return atCost.map(({ leg, lot }) => {
      const held = [...(holdings.get(keyOf(leg))?.lots.values() ?? [])];
      // Shares that vest are sold for their tax in the same entry.
      const isOfEntry = atCost.some(
        (other) =>
          keyOf(other.leg) === keyOf(leg) &&
          other.lot.cost === lot.cost &&
          other.leg.units.plus(leg.units).gte(0),
      );
      return {
        leg,
        lot,
        closes:
          held.some(({ units }) => units.s !== leg.units.s) ||
          (leg.units.isNegative() && isOfEntry),
        isTotal: postingAmounts(lineOf(entry, leg))?.price?.total,
      };
    });
  };

  /** Where a gain of `entry` goes, as a message names it. */
  const gainsAccountOf = (entry: Transaction, mayTake = (_: Leg) => true) => {
    const own = legsOf(entry).find(
      (leg) =>
        rootOf(leg.account) === roots.income &&
        !isNamed(leg.account, "otherIncome") &&
        mayTake(leg),
    );
    const [named] = gainsAccounts;
    return (
      own?.account ??
      named ??
      `an income account, such as ${roots.income}:Gains`
    );
  };

  /** Report the `legs` with no cost of one sign that `holding` has lots for. */
  const report = (
    entry: Transaction,
    legs: Leg[],
    holding: Holding,
    isFirst: boolean,
  ): Map<Leg, string[]> => {
    const { side, loose } = holding;
    const total = sumOf(legs.map(({ units }) => units));
    const covered =
      loose.s !== total.s && loose.abs().isGreaterThanOrEqualTo(total.abs());
    if (side === 0 || total.isZero() || covered) return new Map();
    const closes = total.s !== side;
    const reported = legs.filter(({ price }) => closes || price !== undefined);
    if (reported.length > 0) holding.reported = side;
    const corrected = new Map<Leg, string[]>();
    for (const leg of reported) {
      const correction = closes
        ? closing(
            entry,
            leg,
            holding,
            methodOf(leg.account),
            roots,
            gainsAccountOf(entry),
          )
        : adding(leg);
      const blank =
        correction.kind === "sale" && isFirst && leg === reported[0]
          ? blankOf(entry)
          : undefined;
      if (blank) {
        const isUnnamed = (other: Leg) =>
          !other.posting.cost && holdings.has(keyOf(other));
        correction.paid = amountOfBlank(
          entry,
          costedOf(entry),
          blank,
          isUnnamed,
          roots,
        );
      }
      const message = messageOf(
        leg,
        correction,
        !explained.has(correction.kind),
      );
      explained.add(correction.kind);
      corrected.set(leg, correction.forms);
      fault(entry, leg, UNNAMED_LOT_CODE, message);
    }
    return corrected;
  };

  /** The lots that a reported move keeps, by the lot that it is booked at. */
  const kept = new Map<string, MovedLot[]>();
  const keptKey = (leg: Leg, { cost }: Lot) => `${keyOf(leg)}\u0000${cost}`;

  /** The lots of `lot`'s units, which a move reported before may have kept. */
  const partsOf = (leg: Leg, lot: Lot): MovedLot[] => {
    const lots = kept.get(keptKey(leg, lot));
    if (!lots) return [{ ...lot, units: lot.units.abs() }];
    let left = lot.units.abs();
    return lots.flatMap((from) => {
      const units = BigNumber.min(left, from.units);
      left = left.minus(units);
      return units.isZero() ? [] : { ...from, units };
    });
  };

  /** Report the `legs` of an entry that take in the lots it moves undated. */
  const reportMoves = (entry: Transaction, legs: readonly Leg[]) => {
    const atCost = legs.flatMap((leg) => {
      const lot = lotOf(leg);
      const method = methodOf(leg.account);
      if (!lot || leg.units.isZero()) return [];
      if (method === "NONE" || method === "AVERAGE") return [];
      const held = holdings.get(keyOf(leg))!.lots.get(lot.cost);
      return { leg, lot, closes: held && held.units.s !== leg.units.s };
    });
    for (const sides of Map.groupBy(atCost, ({ leg }) => leg.currency).values())
      for (const sign of [-1, 1]) {
        const given = sides.flatMap(({ leg, lot, closes }) =>
          closes && leg.price === undefined && leg.units.s === sign
            ? [partsOf(leg, lot)]
            : [],
        );
        const arrivals = sides.flatMap(({ leg, lot, closes }): Arrival[] => {
          if (closes || leg.units.s === sign) return [];
          const isFilledIn =
            lot.date === entry.date && !statesDate(lineOf(entry, leg));
          const date = isFilledIn ? undefined : lot.date;
          return [{ ...lot, leg, units: leg.units.abs(), date }];
        });
        for (const move of undatedMoves(entry, given, arrivals, roots)) {
          const message = move.message(!explained.has("undated"));
          explained.add("undated");
          fault(entry, move.leg, UNDATED_LOT_CODE, message);
          kept.set(keptKey(move.leg, lotOf(move.leg)!), move.lots);
        }
      }
  };

  /**
   * Report a posting that opens or adds to a lot dated after its entry.
   *
   * Judged in the entry's order, as booking takes them: a posting reduces
   * when what its account holds of the commodity at cost, with the entry's
   * earlier postings, runs the other way. A sale that selects a lot by its
   * date, whatever that date is, is left alone. Units that the entry moves
   * keep the date of their lot, so one that has such a date is left alone too,
   * and any other is told that date. Accounts booked `NONE` or `AVERAGE` are
   * left alone, as in {@link reportMoves}.
   */
  const reportLateLots = (entry: Transaction, legs: readonly Leg[]) => {
    const atCost = legs.flatMap((leg) => {
      const lot = lotOf(leg);
      const method = methodOf(leg.account);
      if (!lot || leg.units.isZero()) return [];
      if (method === "NONE" || method === "AVERAGE") return [];
      const holding = holdings.get(keyOf(leg))!;
      return { leg, lot, holding, held: holding.lots.get(lot.cost) };
    });
    if (atCost.every(({ lot }) => lot.date <= entry.date)) return;
    const running = new Map<Holding, BigNumber>();
    const opened = new Set<string>();
    for (const { leg, lot, holding, held } of atCost) {
      const before =
        running.get(holding) ??
        sumOf([...holding.lots.values()].map(({ units }) => units));
      running.set(holding, before.plus(leg.units));
      const reduces = !before.isZero() && before.s !== leg.units.s;
      if (reduces || lot.date <= entry.date) continue;

      const moved = atCost.filter(
        (from) =>
          from.leg.currency === leg.currency &&
          from.leg.price === undefined &&
          from.leg.units.s !== leg.units.s &&
          from.held !== undefined &&
          from.held.units.s !== from.leg.units.s,
      );
      if (moved.some((from) => from.lot.date === lot.date)) continue;
      const alike = moved.filter((from) => isSameCost(from.lot, lot));
      const dates = new Set(
        (alike.length > 0 ? alike : moved).map((from) => from.lot.date),
      );
      const forms = (dates.size > 0 ? [...dates] : [undefined])
        .map((date) => `\`${textOf(leg, costText({ ...lot, date }))}\``)
        .join(" or ");

      const key = [keyOf(leg), lot.cost, leg.units.s].join("\u0000");
      const adds = opened.has(key) || held?.units.s === leg.units.s;
      opened.add(key);
      const what = `${textOf(leg, lot.cost)} ${adds ? "adds to" : "opens"} a lot dated ${lot.date}`;
      const how =
        dates.size > 0
          ? `The entry moves units that keep the date of their lot: ${forms}`
          : `Drop the lot's date so booking dates it ${entry.date}: ${forms}, or date the entry ${lot.date}`;
      const message = explained.has("late")
        ? `${what} either, after the entry's date ${entry.date}: ${forms}`
        : `${what}, after the entry's date ${entry.date}. A lot's date is the day its units were acquired, so a sale before ${lot.date} could not count the time held from it. ${how}`;
      explained.add("late");
      fault(entry, leg, LATE_LOT_CODE, message);
    }
  };

  let byDay: Map<string, Transaction[]> | undefined;
  const onDay = (date: string): Transaction[] => {
    byDay ??= Map.groupBy(
      directives.filter((entry) => entry.type === "transaction"),
      (entry) => entry.date,
    );
    return byDay.get(date) ?? [];
  };

  /** Report an entry whose sales have a gain that no posting takes. */
  const reportGain = (entry: Transaction) => {
    if (!entry.postings.some(({ cost, price }) => cost && price)) return;
    const costed = costedOf(entry);
    const blank = blankOf(entry);
    if (blank === null) return;
    const untaken = untakenGain(entry, costed, blank, {
      roots,
      settles: (account, currency) => settled.has(keyOf({ account, currency })),
      holds: (account, currency) => holdings.has(keyOf({ account, currency })),
      onDay,
      gainsAccount: gainsAccountOf(entry, ({ units }) => units.isZero()),
    });
    if (!untaken) return;
    const message = untaken.message(!explained.has("untaken"));
    explained.add("untaken");
    fault(entry, untaken.leg, UNTAKEN_GAIN_CODE, message);
  };

  /** A lot by its cost; an average is one lot, whatever each purchase cost. */
  const lotKey = (account: string, lot: Lot) =>
    methodOf(account) === "AVERAGE" ? lot.currency : lot.cost;

  /** Whether entries below `entry` on its day bring what `leg` gives up. */
  const comesInThatDay = (entry: Transaction, leg: Leg): boolean => {
    const day = onDay(entry.date);
    const later = day
      .slice(day.indexOf(entry) + 1)
      .filter((other) => !isUnbookedDirective(other))
      .flatMap(atCostOf);
    const same = later.filter((one) => keyOf(one.leg) === keyOf(leg));
    return sumOf(same.map((one) => one.leg.units)).gt(0);
  };

  const around: LedgerAround = {
    roots,
    methodOf,
    holdingOf: (leg) => holdings.get(keyOf(leg)),
    holders,
  };

  /** What `entry` gives up that its accounts do not hold, if anything. */
  const lackingOf = (entry: Transaction, isJudged: boolean) => {
    const atCost = atCostOf(entry);
    const lacking = lackingIn(atCost, around);
    if (lacking.length === 0) return undefined;
    const sent: Sent = { entry, atCost, blank: blankOf(entry) };
    const forGood = lacking.filter(({ leg }) => !comesInThatDay(entry, leg));
    const taken = lacking.filter(({ leg }) => stranded.has(leg.posting));
    const isStranded = !isJudged && taken.length > 0;
    const unheld = isStranded ? taken : unheldLots(forGood, sent, around);
    const mistaken = unheld.filter((one) => !isShortStill(one, sent, around));
    return { lacking, forGood, unheld, isStranded, mistaken, sent };
  };

  /** What `leg` of an entry that is not judged lacks, given what the entry does. */
  const lackOf = (
    entry: Transaction,
    leg: Leg,
    lack: ReturnType<typeof lackingOf>,
  ): Lack["kind"] | undefined => {
    if (isUnbookedDirective(entry) || !isTold(leg, around)) return "unknown";
    const one = lack?.lacking.find((its) => its.leg.posting === leg.posting);
    if (!lack || !one) return undefined;
    if (!lack.forGood.includes(one)) return "later";
    return isShortStill(one, lack.sent, around) ? "short" : "unheld";
  };

  /** How to send the lots that an entry gives up where they are not held. */
  const correctUnheld = (
    entry: Transaction,
    { unheld, sent, isStranded }: NonNullable<ReturnType<typeof lackingOf>>,
  ): UnheldCorrection[] =>
    correctionsOf(unheld, sent, around, {
      stranded: isStranded ? named(entry) : undefined,
      isTakenByAdd: (leg) => takenByAdd.has(keyOf(leg)),
      statesDate: (leg) => statesDate(lineOf(entry, leg)),
      isTotal: (leg) =>
        postingAmounts(lineOf(entry, leg))?.price?.total === true,
      comesInOn: ({ leg, lot }) =>
        directives
          .slice(directives.indexOf(entry) + 1)
          .find(
            (later): later is Transaction =>
              later.type === "transaction" &&
              (isStranded || later.date > entry.date) &&
              atCostOf(later).some(
                (one) =>
                  keyOf(one.leg) === keyOf(leg) &&
                  one.leg.units.gt(0) &&
                  isSameCost(one.lot, lot),
              ),
          )?.date,
      amountOfBlank: (legs) =>
        sent.blank
          ? amountOfBlank(
              entry,
              costedOf(entry).map((one) => ({
                ...one,
                closes:
                  one.closes ||
                  legs.some(({ leg }) => leg.posting === one.leg.posting),
              })),
              sent.blank,
              () => false,
              roots,
            )
          : undefined,
      gainsAccount: () => gainsAccountOf(entry),
    });

  /** Say which entry left the units that `leg`, refused, met. */
  const explain = (entry: Transaction, leg: Leg, holding: Holding) => {
    const { booked, opener, side, mistake } = holding;
    const key = refusalKey(
      leg.currency,
      leg.account,
      entry.date,
      entry.narration ?? "",
    );
    if (mistake && leg.units.gt(0) && !holding.isShort && !holding.long.gt(0)) {
      causes.set(
        key,
        `the account is short of ${leg.currency} since ${named(mistake.entry)}, whose posting \`${textOf(mistake.leg, lotOf(mistake.leg)!.cost)}\` gives up a lot that it did not hold${mistake.forms.length > 0 ? `. Correct that entry first: ${listed(mistake.forms)}` : ""}`,
      );
    }
    // A lot of the other sign is what its cost fails to name.
    if (!opener || booked.isZero() || booked.s === leg.units.s) return;
    if (side !== 0 && side !== leg.units.s) return;
    const advice =
      opener.forms.length > 0
        ? `. Correct that entry first: ${listed(opener.forms)}`
        : opener.entry.date === entry.date && booked.isNegative()
          ? ". A sale goes below the purchase it sells, and names its lot"
          : "";
    causes.set(
      key,
      `the account ${booked.isNegative() ? "is short" : "holds"} ${booked.abs().toFixed()} ${leg.currency} with no cost since ${named(opener.entry)}, whose posting \`${textOf(opener.leg)}\` names no ${booked.isNegative() ? "lot" : "cost"}${advice}`,
    );
  };

  /** Book a posting with no cost, which has `forms` when it was reported. */
  const bookLoose = (
    entry: Transaction,
    leg: Leg,
    holding: Holding,
    forms: string[] | undefined,
  ) => {
    const booked = holding.booked.plus(leg.units);
    if (holding.booked.isZero() || booked.s !== holding.booked.s) {
      holding.opener = { entry, leg, forms: forms ?? [] };
    }
    holding.booked = booked;
    if (!forms) holding.loose = holding.loose.plus(leg.units);
  };

  for (const entry of directives) {
    if (entry.type === "open") {
      const { account, booking } = entry;
      if (booking) methods.set(account, booking);
      if (rootOf(account) === roots.income && isNamedForGains(account)) {
        gainsAccounts.add(account);
      }
    }
    if (entry.type === "close") gainsAccounts.delete(entry.account);
    if (entry.type !== "transaction") continue;
    const legs = legsOf(entry).filter(
      (leg) => holdings.has(keyOf(leg)) && !isAtOwnCost(leg),
    );
    const reported = new Map<Leg, string[]>();
    const isJudged =
      legs.length > 0 && !isGeneratedDirective(entry) && judged(entry);
    if (isJudged) {
      // Units with no cost cover an entry's postings together.
      const alike = Map.groupBy(
        legs.filter(
          ({ posting, account }) =>
            !posting.cost && methodOf(account) !== "NONE",
        ),
        (leg) => `${keyOf(leg)}\u0000${leg.units.s}`,
      );
      for (const group of alike.values()) {
        const holding = holdings.get(keyOf(group[0]!))!;
        const isFirst = reported.size === 0;
        report(entry, group, holding, isFirst).forEach((forms, leg) =>
          reported.set(leg, forms),
        );
      }
    }
    const refused = isUnbookedDirective(entry);
    const given = legs.filter(
      ({ posting, units }) => posting.cost && units.lt(0),
    );
    const lack =
      !refused && given.length > 0 ? lackingOf(entry, isJudged) : undefined;
    if (isJudged && isAdd) given.forEach((leg) => takenByAdd.add(keyOf(leg)));
    if (!isJudged && !isGeneratedDirective(entry)) {
      for (const leg of given) {
        const kind = lackOf(entry, leg, lack);
        if (!kind) continue;
        lacks.push({ key: lackKey(entry, leg), kind, posting: leg.posting });
      }
    }
    const unheld = lack?.unheld.length ? correctUnheld(entry, lack) : [];
    const isStranded = lack?.isStranded === true;
    // A parse that places no posting may find too much. Its messages are not
    // read.
    const isSure = lack?.sent.blank !== undefined;
    const told = new Map<PostingJson, Told | undefined>();
    const mistaken = new Set(lack?.mistaken.map(({ leg }) => leg.posting));
    for (const one of unheld) {
      const { leg, forms, message } = one;
      if (isSure && mistaken.has(leg.posting)) {
        holdings.get(keyOf(leg))!.mistake = { entry, leg, forms };
      }
      if (!isJudged && !isStranded) continue;
      const kind = isStranded ? "stranded" : "unheld";
      const text = isSure ? message(!explained.has(kind)) : "";
      explained.add(kind);
      if (isStranded) lost.push(errorAt(entry, leg, UNHELD_LOT_CODE, text));
      else fault(entry, leg, UNHELD_LOT_CODE, text);
      one.told.forEach((to, posting) => told.set(posting, to));
    }
    // An entry is judged again once it names the account that has its lot.
    if (isJudged && unheld.length === 0 && !refused) {
      reportLateLots(entry, legs);
      if (legs.length > 1) reportMoves(entry, legs);
      // A posting that names no lot has the amounts in its own message.
      if (reported.size === 0) reportGain(entry);
    }
    if (!refused) {
      settledBy(entry, roots).forEach((leg) => settled.add(keyOf(leg)));
    }
    for (const leg of legs) {
      const holding = holdings.get(keyOf(leg))!;
      const { posting, account } = leg;
      if (refused) {
        if (posting.cost) explain(entry, leg, holding);
        holding.isUnread = true;
        continue;
      }
      if (told.has(posting)) {
        const to = told.get(posting);
        for (const lot of to?.lots ?? []) {
          holdings.get(keyOf(to!))?.add(lotKey(to!.account, lot), lot);
        }
        continue;
      }
      if (!posting.cost) {
        bookLoose(entry, leg, holding, reported.get(leg));
      }
      const lot = lotOf(leg);
      if (lot === null) continue;
      if (leg.units.gt(0) && holding.isShort) holding.covered.add(lot.cost);
      const key = lotKey(account, lot);
      holding.add(key, lot);
      if (mistaken.has(posting)) holding.mistaken.add(key);
    }
  }
  return { found, lost, lacks, causes };
}

/** A reduction that found no lot, as the engine words it. */
const NO_LOT =
  /^(No matching lot for (\S+) in (\S+))( \((\d{4}-\d{2}-\d{2}), "(.*)"\))$/s;

/**
 * `errors` of a ledger, where one that finds no lot names the entry that is
 * the reason. The entry's date and narration stay last, which tell a known
 * error from a new one (`new-ledger-errors.ts`).
 */
function withCauses(
  errors: readonly BeancountErrorPublic[],
  causes: Reading["causes"],
): BeancountErrorPublic[] {
  return errors.map((error) => {
    const [, what, currency, account, tag, date, narration] =
      NO_LOT.exec(error.message) ?? [];
    const cause =
      what && causes.get(refusalKey(currency!, account!, date!, narration!));
    return cause ? { ...error, message: `${what}: ${cause}${tag}` } : error;
  });
}

/** Whether any file writes a cost: a ledger with none has no lots to name. */
const writesCosts = ({ files }: LedgerFiles) =>
  Object.values(files).some((text) => text.includes("{"));

/**
 * The postings of `after`, the ledger that a write leaves, that lost their lot
 * to it. Those of the entries it brings are among them. `parse` reads the
 * ledger before the write as `after` was read.
 */
async function strandedIn(
  after: LedgerSnapshot,
  ledger: LedgerFiles,
  replaced: ReplacedEntries | undefined,
  parse: (ledger: LedgerFiles) => Promise<LedgerSnapshot>,
): Promise<ReadonlySet<PostingJson>> {
  const lacksIn = (snapshot: LedgerSnapshot, of: LedgerFiles) =>
    readLots(snapshot, of, () => false).lacks;
  const lacks = replaced ? lacksIn(after, ledger) : [];
  if (!replaced || lacks.length === 0) return new Set();
  const before = await parse(replaced.ledger);
  return strandedBy(lacksIn(before, replaced.ledger), lacks);
}

/**
 * `errors` of the ledger a write would leave, with those of its postings that
 * name no lot, move one without its date, leave a gain untaken, give up a lot that
 * is not held, or open a lot dated after the entry, first: an imbalance beside
 * one is mostly the gain it lacks. Where an entry finds no lot, its error names
 * the one that is the reason.
 *
 * `written` are the lines of the entries the write brings. `replaced` is the
 * ledger that it finds, and the lines there of the entries that it replaces: a
 * posting that had the same error there is not new, and one of another entry
 * that gave up a lot there and finds none now is an error as well.
 */
export async function withLotErrors(
  errors: readonly BeancountErrorPublic[],
  ledger: LedgerFiles,
  written: readonly ReplacedSourceRange[],
  replaced?: ReplacedEntries,
): Promise<BeancountErrorPublic[]> {
  if (!writesCosts(ledger)) return [...errors];
  // Most ledgers have no such posting, and need no other parse.
  const unplaced = await parseUnplaced(ledger);
  const all = readLots(unplaced, ledger, () => true);
  let stranded = await strandedIn(unplaced, ledger, replaced, parseUnplaced);
  if (all.found.length === 0 && stranded.size === 0) {
    return withCauses(errors, all.causes);
  }
  const snapshot = await parsePlaced(ledger);
  if (stranded.size > 0) {
    stranded = await strandedIn(snapshot, ledger, replaced, parsePlaced);
  }
  const replaces = replaced !== undefined && replaced.lines.length > 0;
  const own = readLots(
    snapshot,
    ledger,
    startsIn(written),
    stranded,
    !replaces,
  );
  let { found } = own;
  if (found.length > 0 && replaces) {
    const was = await parsePlaced(replaced.ledger);
    const before = readLots(was, replaced.ledger, startsIn(replaced.lines));
    found = notHad(found, before.found);
  }
  return [
    ...found.map(({ error }) => error),
    ...own.lost,
    ...withCauses(errors, new Map([...own.causes, ...all.causes])),
  ];
}
