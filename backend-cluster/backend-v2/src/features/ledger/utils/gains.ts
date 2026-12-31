import BigNumber from "bignumber.js";
import { BadUserInputError, echoValue } from "@/shared/errors";
import { toCalendarDate } from "./directive-date";
import {
  decimal,
  inPythonContext,
  plain,
  PYTHON_DECIMAL_PRECISION,
  pythonQuotient,
} from "./python-decimal";
import { lotPrice, SoldLots } from "./undone-sales";
import type { Return, Sale, Taken } from "./undone-sales";
import { UnpricedSales } from "./unpriced-sales";
import type {
  JournalCostPublic,
  JournalPostingPublic,
  JournalTransactionPublic,
} from "@/foundation/fava";

/**
 * Realized gain/loss per reduction, mirroring `bea report capital-gains`
 * (`_capital_gains` in `cli/src/bea_engine/report.py`).
 *
 * A reduction is a posting that shrinks a lot its account already holds,
 * in either direction: a sale out of a long lot, or a cover (a payment
 * settling a costed payable) into a short one. Each account's costed
 * inventory is followed from the first transaction, whatever the window,
 * and a row reports only what a priced posting actually closed. Reading
 * negative postings alone dropped every cover and listed each short
 * opening as a zero-gain sale (w1/307, the CLI's w5/1035). A reduction
 * without a price states no proceeds, so it is never a row. Splits and
 * own-account transfers are such reductions, and so are ticker changes and
 * stock-for-stock mergers: they carry their basis along, which
 * {@link UnpricedSales} reads from the rest of the transaction. Any other
 * one, such as a sale to cash written without `@`, or units sold and bought
 * back, may have booked a gain, so it is listed in `unpriced_reductions` by
 * its entry hash rather than dropped (w1/308, w1/634, w1/763).
 * FIFO vs specific-lot is the ledger's own booking, already resolved in
 * the posting's cost — except under `"NONE"`, which resolves nothing, so a
 * posting that runs against no lot of its own key reduces the account's
 * net holding at its own cost (w1/323). Each row and unpriced reduction
 * carries the lot's label (`{100 USD, "grant-1"}`), null without one, which
 * tells apart lots with the same cost and date, such as two grants vested
 * on one day (w1/408, the CLI's w1/407). Proceeds and basis stay in their
 * own currencies, and totals never sum across currencies. The one-year
 * boundary is the acquisition date's anniversary, with no tax logic. A lot
 * dated after the sale that reduces it, which only a hand edit writes, has
 * no holding period: a negative count filed its gain under one year or less.
 * Its row is held for an unknown time, as an undated lot's is, and
 * `lots_dated_after_sale` names the sale (w1/551, the CLI's w1/549). An
 * entry that undoes a sale, which {@link SoldLots} tells from a purchase, is
 * a row for each sale it takes back: every figure negative, under that
 * sale's holding period, so the two cancel in one bucket. Without a price it
 * is listed in `unpriced_reductions`, its quantity negative (w1/733). No
 * quotes are read, so every figure is booked arithmetic, rounded as the
 * CLI's `Decimal` arithmetic rounds it, and a `@@` sale's proceeds are its
 * written total, which its lots share so that they sum to it
 * ({@link totalShare}). A lot opened at a `{{total}}` or `{per # total}`
 * cost reads each sale's basis as that sale booked its gain
 * ({@link atCostPlaces}). Number strings are normalized rather than
 * scale-preserved, as in holdings. `account` selects the account that held
 * the lot. Where it matches none of those but another account the sales post
 * to, such as the one that took the gain, `warnings` says so and names the
 * accounts to ask for (w31-routine/674, the CLI's w1/768).
 */

type GainsRow = {
  account: string;
  commodity: string;
  acquired: string | null;
  label: string | null;
  sold: string;
  held_days: number | null;
  long_held: boolean | null;
  quantity: { number: string; currency: string };
  proceeds: { number: string; currency: string };
  basis: { number: string; currency: string };
  gain: { number: string; currency: string };
};

/**
 * A lot reduction, or an undone sale with a negative quantity, that the rows
 * leave out for want of a price. The CLI names its
 * `file` and `line`; the hosted journal carries neither, so the entry hash
 * stands in — getEntryContext returns the entry's file, line and text.
 */
type UnpricedReduction = {
  date: string;
  entry_hash: string;
  account: string;
  commodity: string;
  acquired: string | null;
  label: string | null;
  quantity: { number: string; currency: string };
  cost: { number: string; currency: string };
};

/**
 * A sale whose row has no holding period because its lot is dated after it.
 * As for an unpriced reduction, the entry hash stands in for the CLI's
 * `file` and `line`.
 */
type LotDatedAfterSale = {
  date: string;
  entry_hash: string;
  account: string;
  commodity: string;
  acquired: string;
  label: string | null;
};

export type GainsResult = {
  rows: GainsRow[];
  totals: {
    one_year_or_less: Record<string, string>;
    more_than_one_year: Record<string, string>;
    holding_unknown: Record<string, string>;
  };
  unpriced_reductions: UnpricedReduction[];
  lots_dated_after_sale: LotDatedAfterSale[];
  /** Empty, or the one line of {@link salesHeldElsewhere}. */
  warnings: string[];
};

/** Strict `YYYY-MM-DD`, valid calendar date — `date.fromisoformat`. */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseBound(value: string, name: "from-date" | "to-date"): string {
  const match = ISO_DATE.exec(value);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    // The round-trip core lives in directive-date: the same `Date.UTC`
    // years 0–99 fix already had to land here separately (w31-routine/060).
    if (toCalendarDate(year, month, day)) {
      return value;
    }
  }
  throw new BadUserInputError(
    `Invalid ${name} '${echoValue(value)}'. Use YYYY-MM-DD.`,
  );
}

/**
 * Inclusive sale-date bounds; malformed input is refused, as is a
 * from-date after the to-date — `_date_bounds` verbatim.
 */
export function resolveGainsBounds(
  fromDate: string | undefined,
  toDate: string | undefined,
): { start: string | null; end: string | null } {
  const start =
    fromDate === undefined ? null : parseBound(fromDate, "from-date");
  const end = toDate === undefined ? null : parseBound(toDate, "to-date");
  if (start !== null && end !== null && start > end) {
    throw new BadUserInputError(
      `from-date '${fromDate}' is after to-date '${toDate}'.`,
    );
  }
  return { start, end };
}

/**
 * Refuse bounds that share no day with `time`'s period, `[begin, end)` as the
 * ledger read it — `_refuse_window_outside_time` (w1/248). Intersected, they
 * reported no rows and zero totals, so a request that mixed up the two read
 * as a period without sales (w31-routine/648). A bound on the period's last
 * day still shares that day.
 */
export function refuseBoundsOutsideTime(
  period: { begin: string; end: string },
  bounds: { start: string | null; end: string | null },
): void {
  const last = new Date(0);
  const [year, month, day] = period.end.split("-").map(Number);
  last.setUTCFullYear(year, month - 1, day - 1);
  const stated = `${period.begin} through ${last.toISOString().slice(0, 10)}`;
  if (bounds.end !== null && bounds.end < period.begin) {
    throw new BadUserInputError(
      `to-date '${bounds.end}' is before the time period ${stated}.`,
    );
  }
  if (bounds.start !== null && bounds.start >= period.end) {
    throw new BadUserInputError(
      `from-date '${bounds.start}' is after the time period ${stated}.`,
    );
  }
}

/** Whole days between two ISO dates — `(sold - acquired).days`. */
function heldDays(acquired: string, sold: string): number {
  const day = 24 * 60 * 60 * 1000;
  return Math.round(
    Date.parse(`${sold}T00:00:00Z`) / day -
      Date.parse(`${acquired}T00:00:00Z`) / day,
  );
}

/** An ISO date as the number `YYYYMMDD`, which orders as `(year, month, day)` does. */
function dateKey(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number);
  return year * 10_000 + month * 100 + day;
}

/**
 * "More than one year" by calendar date, not `held > 365`: a year that
 * spans 29 February has 366 days, so a lot held exactly one year passed
 * the day count (w1/249). Adding 10000 to the key adds a year, as `bea`
 * compares `(year + 1, month, day)`: 29 February plus a year falls between
 * 28 February and 1 March, and the anniversary of a lot bought in 9999 is
 * year 10000, which as ISO text would sort before 9999 (w31-routine/478).
 */
function heldLong(acquired: string, sold: string): boolean {
  return dateKey(sold) > dateKey(acquired) + 10_000;
}

/**
 * Beancount's inventory key, `(units.currency, Cost)`: `100` and `100.00`
 * are one lot, as `Decimal` equality makes them.
 */
function lotKey(currency: string, cost: JournalCostPublic, number: BigNumber) {
  return JSON.stringify([
    currency,
    number.toFixed(),
    cost.currency,
    cost.date,
    cost.label ?? null,
  ]);
}

/** One lot an account holds: its key's parts and its units. */
type HeldLot = {
  currency: string;
  cost: JournalCostPublic;
  number: BigNumber;
  units: BigNumber;
};

/**
 * Whether a posting of `units` shrinks a holding of `held`: a sale from a long
 * one, a cover into a short one. A zero posting moves nothing either way, so
 * it is neither, as {@link UnpricedSales} already holds for the same-transaction
 * side (w31-routine/599, the CLI's #334).
 */
function runsAgainst(held: BigNumber, units: BigNumber): boolean {
  return !held.isZero() && !units.isZero() && held.gt(0) !== units.gt(0);
}

/**
 * The cost of the one held lot a reduction by cost alone names, or null
 * with none or several — `_named_lot` for the CLI. That lot is on the
 * other side of the posting, at its cost number and currency, and has its
 * label when the posting names one (w1/323). Its date is the acquisition
 * date and its label the one the row carries.
 */
function namedLot(
  lots: Iterable<HeldLot>,
  currency: string,
  cost: JournalCostPublic,
  number: BigNumber,
  units: BigNumber,
): JournalCostPublic | null {
  const named: JournalCostPublic[] = [];
  for (const lot of lots) {
    if (
      lot.currency === currency &&
      runsAgainst(lot.units, units) &&
      lot.number.eq(number) &&
      lot.cost.currency === cost.currency &&
      (cost.label == null || lot.cost.label === cost.label)
    ) {
      named.push(lot.cost);
    }
  }
  return named.length === 1 ? named[0]! : null;
}

type GainsParams = {
  transactions: readonly JournalTransactionPublic[];
  window: ReadonlySet<string> | null;
  /** The `account` filter as the caller wrote it, which `warnings` quotes. */
  account?: string;
  /** Whether that filter matches an account, asked only of {@link lotEntryAccounts}. */
  inScope: (account: string) => boolean;
  /** The ledger's root accounts, by which {@link SoldLots} tells an undone sale. */
  roots: readonly string[];
  start: string | null;
  end: string | null;
  /** Source text by entry hash, for {@link unevenTotalEntries}' entries. */
  sources?: ReadonlyMap<string, string>;
};

/**
 * The accounts of each booked entry with a lot in it: those that hold the
 * lots, and those beside them that took the gain, the cash or a fee.
 */
export function lotEntryAccounts(
  transactions: readonly JournalTransactionPublic[],
): Set<string> {
  const accounts = new Set<string>();
  for (const entry of transactions) {
    if (entry.not_booked === true) continue;
    if (!entry.postings.some((posting) => posting.cost)) continue;
    for (const posting of entry.postings) accounts.add(posting.account);
  }
  return accounts;
}

/** How many accounts {@link salesHeldElsewhere} names before it counts the rest. */
const ACCOUNTS_NAMED = 5;

/** The accounts whose sales, and whose reductions without a price, only `account` leaves out. */
type PassedOver = { sales: Set<string>; unpriced: Set<string> };

/**
 * Why `account` finds no sale where entries with sales post to an account it
 * matches — `_sales_held_elsewhere` for the CLI. The matched account may be
 * that of the gain, the cash or a fee, or one that bought in the same entry,
 * so the line says only that the sales post to it.
 */
function salesHeldElsewhere(
  account: string,
  { sales, unpriced }: PassedOver,
): string {
  const found = [
    ...(sales.size > 0 ? ["sales"] : []),
    ...(unpriced.size > 0 ? ["lot reductions without a price"] : []),
  ].join(" and ");
  const names = [...new Set([...sales, ...unpriced])].sort();
  const named = names.slice(0, ACCOUNTS_NAMED);
  const rest = names.length - named.length;
  let last = "";
  if (rest > 0) {
    last = ` and ${rest} more (leave out \`account\` to list them all)`;
  } else if (named.length > 1) {
    last = ` and ${named.pop()}`;
  }
  const asked = echoValue(account);
  return (
    `No sales from ${asked}: \`account\` selects the account that held what was sold. ` +
    `${found[0]!.toUpperCase()}${found.slice(1)} that post to ${asked} are listed under ${named.join(", ")}${last}.`
  );
}

/** Whether the report lists `entry`'s rows: in the window and the sale-date bounds. */
function isReported(
  entry: JournalTransactionPublic,
  { window, start, end }: Pick<GainsParams, "window" | "start" | "end">,
): boolean {
  return (
    (window === null || window.has(entry.entry_hash)) &&
    (start === null || entry.date >= start) &&
    (end === null || entry.date <= end)
  );
}

/**
 * Closed lots, oldest sale first. `transactions` is the whole journal,
 * newest-first, and is read back to front so every lot is known before
 * it is reduced. `window` holds the entry hashes the `time` filter keeps,
 * or null without one; like `start`/`end` and `inScope`, it narrows the
 * rows and never the inventory.
 */
export function composeGains(params: GainsParams): GainsResult {
  const { transactions, window, account, inScope, roots, start, end, sources } =
    params;
  // Each row beside the place of its posting: an entry can take back a sale
  // its day loads after it.
  const rows: Placed<GainsRow>[] = [];
  const unpriced: Placed<UnpricedReduction>[] = [];
  const datedAfter: LotDatedAfterSale[] = [];
  const soldLots = new SoldLots(roots, ({ units, cost }) =>
    lotKey(units.currency, cost!, new BigNumber(cost!.number)),
  );
  const held = new Map<string, Map<string, HeldLot>>();
  // Each account's net units of a commodity per cost currency. `"NONE"`
  // booking matches no lot: a sale written `{100 USD}` names no lot date
  // (the journal dates it on its own day, as Beancount does, or answers `""`
  // from a ledger service before w31-routine/260), so it runs against no held lot of
  // its own key, only against this net, at the cost the engine balanced it
  // and booked its gain at (w1/323).
  const nets = new Map<string, BigNumber>();
  // Each lot opened by a `{{total}}` or `{per # total}` cost. The journal
  // carries only the divided per-unit cost, so a sale's basis carried the
  // quotient's residue (1000.00 over three units read 999.999...9) until
  // {@link atCostPlaces} rounded it as the sale's gain was booked.
  const totalCosts = new Set<string>();

  const passedOver: PassedOver = { sales: new Set(), unpriced: new Set() };

  /** Whether the report lists a sale; one that only `account` leaves out goes to `passedOver`. */
  const listed = (
    entry: JournalTransactionPublic,
    posting: JournalPostingPublic,
  ): boolean => {
    if (!isReported(entry, { window, start, end })) return false;
    if (inScope(posting.account)) return true;
    if (entry.postings.some((leg) => inScope(leg.account))) {
      const kind = lotPrice(posting) === null ? "unpriced" : "sales";
      passedOver[kind].add(posting.account);
    }
    return false;
  };

  /** The first `quantity` units of a priced posting, at its price and at its lot's cost. */
  const amounts = (
    entry: JournalTransactionPublic,
    posting: JournalPostingPublic,
    quantity: BigNumber,
  ): [BigNumber, BigNumber] => {
    const source = sources?.get(entry.entry_hash);
    const cost = posting.cost!;
    const number = new BigNumber(cost.number);
    const key = lotKey(posting.units.currency, cost, number);
    const share = totalPriceShares(entry.postings, source).get(posting);
    const places = totalCosts.has(JSON.stringify([posting.account, key]))
      ? atCostPlaces(entry.postings, cost, source)
      : null;
    const multiplied = inPythonContext(quantity.times(number));
    return [
      share === undefined
        ? inPythonContext(quantity.times(lotPrice(posting)!))
        : totalShare(share, quantity),
      places === null
        ? multiplied
        : multiplied.decimalPlaces(places, BigNumber.ROUND_HALF_EVEN),
    ];
  };

  const unpricedRow = (
    entry: JournalTransactionPublic,
    posting: JournalPostingPublic,
    { acquired, label }: Sale,
    quantity: BigNumber,
  ): UnpricedReduction => ({
    date: entry.date,
    entry_hash: entry.entry_hash,
    account: posting.account,
    commodity: posting.units.currency,
    acquired,
    label,
    quantity: { number: plain(quantity), currency: posting.units.currency },
    cost: {
      number: plain(new BigNumber(posting.cost!.number)),
      currency: posting.cost!.currency,
    },
  });

  const takeBack = (back: Return, { sale, start, quantity }: Taken) => {
    const { entry, posting, place } = back;
    if (!listed(entry, posting)) return;
    if (lotPrice(posting) === null) {
      const row = unpricedRow(entry, posting, sale, quantity.negated());
      unpriced.push({ place, row });
      return;
    }
    let [atPrice, atCost] = amounts(entry, posting, start.plus(quantity));
    if (!start.isZero()) {
      // The posting's units before these took back another sale.
      const [earlierPrice, earlierCost] = amounts(entry, posting, start);
      atPrice = inPythonContext(atPrice.minus(earlierPrice));
      atCost = inPythonContext(atCost.minus(earlierCost));
    }
    const row = gainsRow(entry.date, sale, quantity.negated(), [
      atPrice.negated(),
      atCost.negated(),
    ]);
    rows.push({ place, row });
  };

  for (const [number, entry] of [...transactions].reverse().entries()) {
    // The engine could not book it, so no lot moved (the journal lists it
    // only so it can be fixed).
    if (entry.not_booked === true) continue;
    const source = sources?.get(entry.entry_hash);
    const unpricedSales = new UnpricedSales(entry, roots);
    for (const [leg, posting] of entry.postings.entries()) {
      const units = decimal(posting.units.number);
      const cost = posting.cost;
      const costNumber = decimal(cost?.number);
      if (units === null || !cost || costNumber === null) continue;
      const place: [number, number] = [number, leg];
      let lots = held.get(posting.account);
      if (lots === undefined) {
        lots = new Map();
        held.set(posting.account, lots);
      }
      const currency = posting.units.currency;
      const key = lotKey(currency, cost, costNumber);
      let before = lots.get(key)?.units ?? new BigNumber(0);
      const opening = !runsAgainst(before, units);
      const heldBefore = before;
      const bucketKey = JSON.stringify([posting.account, key]);
      // A dateless cost serializes as `""`; the CLI reads it as no date.
      let acquired: string | null = cost.date === "" ? null : cost.date;
      let label: string | null = cost.label ?? null;
      const netKey = JSON.stringify([posting.account, currency, cost.currency]);
      const net = nets.get(netKey) ?? new BigNumber(0);
      nets.set(netKey, net.plus(units));
      const after = before.plus(units);
      const settle = () => {
        if (after.isZero()) lots.delete(key);
        else
          lots.set(key, { currency, cost, number: costNumber, units: after });
      };
      const saleKeys = [bucketKey];
      // An undated `"NONE"` sale leaves its own key short beside a net that
      // is not, so units put back into that key cover nothing.
      if (opening || !runsAgainst(net, units)) {
        const back = {
          entry,
          posting,
          held: before,
          place,
          taken: new BigNumber(0),
        };
        const undone = soldLots.takeBack(back, bucketKey);
        if (undone.length > 0) {
          settle();
          for (const taken of undone) takeBack(back, taken);
          continue;
        }
      }
      if (opening && runsAgainst(net, units)) {
        const named = namedLot(
          lots.values(),
          currency,
          cost,
          costNumber,
          units,
        );
        acquired = named === null || named.date === "" ? null : named.date;
        if (named !== null) {
          label = named.label ?? null;
          saleKeys.push(
            JSON.stringify([
              posting.account,
              lotKey(currency, named, new BigNumber(named.number)),
            ]),
          );
        }
        before = net;
      }
      settle();
      if (opening) {
        recordTotalCost(
          totalCosts,
          bucketKey,
          source,
          posting,
          cost,
          costNumber,
          heldBefore,
          units,
        );
      }
      // An augmentation: opening or adding to a lot, long or short.
      if (!runsAgainst(before, units)) continue;
      const price = lotPrice(posting);
      // Priced in another currency than the cost, whose difference would
      // carry no single currency, or without a number.
      if (posting.price && price === null) continue;
      const kind = price === null ? unpricedSales.kind(posting) : null;
      if (price === null && kind === null) continue;
      const sale = closedLot(
        entry,
        posting,
        { acquired, label },
        before,
        units,
      );
      if (listed(entry, posting)) {
        if (price === null) {
          const row = unpricedRow(entry, posting, sale, sale.quantity);
          unpriced.push({ place, row });
        } else {
          const figures = amounts(entry, posting, sale.quantity);
          const row = gainsRow(entry.date, sale, sale.quantity, figures);
          rows.push({ place, row });
          if (acquired !== null && acquired > entry.date) {
            datedAfter.push({
              date: entry.date,
              entry_hash: entry.entry_hash,
              account: posting.account,
              commodity: currency,
              acquired,
              label,
            });
          }
        }
      }
      // Units sold in part are not all sold, so no later entry takes the
      // posting back.
      const whole = kind === "sold" || kind === "bought_back";
      if (price !== null || (whole && soldLots.booksGain(entry))) {
        for (const [back, taken] of soldLots.sold(sale, saleKeys)) {
          takeBack(back, taken);
        }
      }
    }
  }
  const found = inPlace(rows);
  const nothingListed = rows.length === 0 && unpriced.length === 0;
  const heldElsewhere = passedOver.sales.size + passedOver.unpriced.size > 0;
  return {
    rows: found,
    totals: bucketTotals(found),
    unpriced_reductions: inPlace(unpriced),
    lots_dated_after_sale: datedAfter,
    warnings:
      account !== undefined && nothingListed && heldElsewhere
        ? [salesHeldElsewhere(account, passedOver)]
        : [],
  };
}

/** A row beside the place of its posting: its entry's in the ledger, then its own. */
type Placed<T> = { place: [number, number]; row: T };

function inPlace<T>(placed: Placed<T>[]): T[] {
  return [...placed]
    .sort(({ place: a }, { place: b }) => a[0] - b[0] || a[1] - b[1])
    .map(({ row }) => row);
}

/** Gains per currency, bucketed by holding period. */
function bucketTotals(rows: readonly GainsRow[]): GainsResult["totals"] {
  const totals = {
    one_year_or_less: new Map<string, BigNumber>(),
    more_than_one_year: new Map<string, BigNumber>(),
    holding_unknown: new Map<string, BigNumber>(),
  };
  for (const row of rows) {
    const bucket =
      row.long_held === null
        ? totals.holding_unknown
        : row.long_held
          ? totals.more_than_one_year
          : totals.one_year_or_less;
    const currency = row.gain.currency;
    bucket.set(
      currency,
      inPythonContext(
        (bucket.get(currency) ?? new BigNumber(0)).plus(row.gain.number),
      ),
    );
  }
  const summed = (bucket: Map<string, BigNumber>): Record<string, string> =>
    Object.fromEntries(
      [...bucket.entries()].map(([code, value]) => [code, plain(value)]),
    );
  return {
    one_year_or_less: summed(totals.one_year_or_less),
    more_than_one_year: summed(totals.more_than_one_year),
    holding_unknown: summed(totals.holding_unknown),
  };
}

/**
 * One written `@@` posting: the lots it booked against in booking order,
 * its total, their units, and whether `total × quantity ÷ units` is exact
 * for every lot.
 */
type TotalPriceRun = {
  legs: JournalPostingPublic[];
  total: BigNumber;
  units: BigNumber;
  divides: boolean;
};

/**
 * One lot's place in its run: the units of the run's lots booked before
 * it, and the total's written decimal places, or null to share it by
 * quantity ({@link totalShare}).
 */
type TotalPrice = {
  total: BigNumber;
  units: BigNumber;
  earlier: BigNumber;
  places: number | null;
};

/**
 * The written `@@` postings behind each run of legs whose per-unit price,
 * multiplied back, misses the total (w31-routine/264, the CLI's w31-routine/263).
 *
 * Beancount keeps a `@@` total only as the total over the posting's units,
 * and the engine's journal carries no more. A total the units do not divide
 * runs to the full precision, so the price times the quantity came back
 * with a residue: `-0.333 QAAAA {100 USD} @@ 5.00 USD` read proceeds of
 * `4.999999999999999999999999999995`. A sale booked against several lots
 * reaches the journal as consecutive legs of one account and commodity,
 * all at one price (w31-routine/206), so such a run is taken as one written posting
 * and its legs' units add up to that posting's. Two such postings side by
 * side make one run too, which the entry's source splits again
 * ({@link lineRuns}).
 */
function totalPriceRuns(
  postings: readonly JournalPostingPublic[],
): TotalPriceRun[] {
  const runs: TotalPriceRun[] = [];
  let start = 0;
  while (start < postings.length) {
    const first = postings[start]!;
    let end = start + 1;
    while (end < postings.length && sameLeg(first, postings[end]!)) end += 1;
    const legs = postings.slice(start, end);
    start = end;
    const price = decimal(first.price?.number);
    if (price === null || !first.cost) continue;
    if (!runsFullPrecision(first.price!.number)) continue;
    const units = legs.reduce(
      (sum, leg) => sum.plus(quantityOf(leg)),
      new BigNumber(0),
    );
    const total = writtenTotal(price, units);
    if (total === null) continue;
    runs.push(priceRun(legs, total, units));
  }
  return runs;
}

/** A leg's quantity, without its sign. */
function quantityOf(leg: JournalPostingPublic): BigNumber {
  return decimal(leg.units.number)?.abs() ?? new BigNumber(0);
}

/** `legs` as the lots of one `@@` total over `units`. */
function priceRun(
  legs: JournalPostingPublic[],
  total: BigNumber,
  units: BigNumber,
): TotalPriceRun {
  const divides = legs.every((leg) => {
    // Python flags the product or the quotient inexact when it rounds.
    const product = total.times(quantityOf(leg));
    return (
      inPythonContext(product).eq(product) &&
      pythonQuotient(product, units).times(units).eq(product)
    );
  });
  return { legs, total, units, divides };
}

/**
 * Each lot's share of the `@@` total its posting states. `source` is the
 * entry's text, which splits a run into the lines it was written as and
 * gives each line's written places ({@link lineRuns}); the report reads it
 * only for an entry with a run whose lots the total does not divide
 * ({@link unevenTotalEntries}).
 */
function totalPriceShares(
  postings: readonly JournalPostingPublic[],
  source: string | undefined,
): Map<JournalPostingPublic, TotalPrice> {
  const shares = new Map<JournalPostingPublic, TotalPrice>();
  const lines = writtenTotalLines(source);
  const dealt = new Set<WrittenTotalLine>();
  for (const run of totalPriceRuns(postings)) {
    const parts = lineRuns(run, lines, dealt) ?? [
      { ...run, places: run.divides ? null : writtenPlaces(lines, run) },
    ];
    for (const { legs, total, units, divides, places } of parts) {
      let earlier = new BigNumber(0);
      for (const leg of legs) {
        shares.set(leg, {
          total,
          units,
          earlier,
          places: divides ? null : places,
        });
        earlier = earlier.plus(quantityOf(leg));
      }
    }
  }
  return shares;
}

/**
 * `quantity`'s share of the total, as `_total_price_share` gives it for the
 * CLI. When the units divide every lot's share, it is `total × quantity ÷
 * units` in Python's context (two 0.333 lots of `@@ 10.00 USD` read `5`
 * each). When they do not, that cut each share the same way down: three
 * 1-unit lots of `@@ 1000.00 USD` read `333.3333333333333333333333333`
 * each, and their gains totalled `699.9999999999999999999999999` against
 * the booked `700.00` (w1/614, the CLI's w1/613). The running quantity
 * splits it instead: a lot's share is the run's share through that lot
 * less its share before it, each rounded half-even to the total's written
 * places. The shares sum to the total and booking order decides which lot
 * takes the odd cent: `333.33`, `333.34`, `333.33`. Places below the unit
 * round to tens and up, as `quantize` does to a total of `1.00E+3`. Without
 * those places (no line in the entry's text writes the total) the share
 * stays `total × quantity ÷ units`.
 */
function totalShare(
  { total, units, earlier, places }: TotalPrice,
  quantity: BigNumber,
): BigNumber {
  const through = (running: BigNumber) =>
    pythonQuotient(inPythonContext(total.times(running)), units);
  if (places === null) return through(quantity);
  const rounded = (running: BigNumber) =>
    through(running)
      .shiftedBy(places)
      .integerValue(BigNumber.ROUND_HALF_EVEN)
      .shiftedBy(-places);
  return rounded(earlier.plus(quantity)).minus(rounded(earlier));
}

/**
 * Entries whose source the report reads for a written total's places,
 * which the journal does not carry: `1000.00` and `1000` divide into the
 * same per-unit price. A sale entry counts when its rows take a share of
 * a `@@` total its lots do not divide, and only inside the report's
 * window, sale dates and account, so most reports read none. An entry
 * counts when one of its postings carries a full-precision cost — a
 * `{{total}}` or `{per # total}` divided over its units — whatever the
 * window, as the inventory is followed from the first transaction: an
 * opening for the total it writes, a sale for the amount it leaves to
 * booking ({@link atCostPlaces}).
 */
export function unevenTotalEntries(
  params: Omit<GainsParams, "sources" | "roots">,
): string[] {
  const { transactions, window, inScope, start, end } = params;
  return transactions
    .filter(
      (entry) =>
        entry.not_booked !== true &&
        ((isReported(entry, { window, start, end }) &&
          totalPriceRuns(entry.postings).some(
            (run) => !run.divides && inScope(run.legs[0]!.account),
          )) ||
          entry.postings.some(
            (posting) =>
              posting.cost != null &&
              runsFullPrecision(posting.cost.number) &&
              inScope(posting.account),
          )),
    )
    .map((entry) => entry.entry_hash);
}

/** A posting line: its optional flag, its account and the rest. */
const POSTING_LINE = /^[ \t]+(?:[!*&#?%A-Z][ \t]+)?(\S+)[ \t]+(.+)$/u;

/** Quoted text and a comment, inside which an `@@` is text, not a price. */
const QUOTED_OR_COMMENT = /"(?:[^"\\]|\\.)*"|;.*$/gu;

/**
 * One token of an amount or a cost spec as Beancount's lexer reads it, with
 * the space around it: a date, a number (grouped or not), an emptied label,
 * an arithmetic operator or parenthesis, `#`, `,` or a currency.
 */
const AMOUNT_TOKEN =
  /\s*(?:(?<date>\d{4,}[-/]\d+[-/]\d+)|(?<number>(?:\d[\d,]*\d|\d)(?:\.\d*)?)|(?<label>"")|(?<operator>[-+*/()])|(?<hash>#)|(?<comma>,)|(?<currency>[A-Z][A-Z0-9'._-]*))\s*/uy;

type AmountToken = { kind: string; text: string };

/** `text` in {@link AMOUNT_TOKEN}s, or null where it has another. */
function amountTokens(text: string): AmountToken[] | null {
  const tokens: AmountToken[] = [];
  const pattern = new RegExp(AMOUNT_TOKEN);
  while (pattern.lastIndex < text.length) {
    const groups = pattern.exec(text)?.groups;
    if (groups === undefined) return null;
    const [kind, token] = Object.entries(groups).find(
      ([, value]) => value !== undefined,
    )!;
    tokens.push({ kind, text: token! });
  }
  return tokens;
}

/**
 * A number as Beancount's grammar evaluates it in Python's default
 * `Decimal` context, with the exponent that gives it: `1000.00` and
 * `(500.00 + 500.00)` keep `-2`, so the CLI's `quantize(total)` rounds a
 * share of either to cents.
 */
type WrittenNumber = { value: BigNumber; exponent: number };

/**
 * The number `tokens` spell, evaluated as Beancount's `number_expr` is
 * (`+ - * /`, parentheses, and a sign before any operand, which binds
 * tightest), or null when they spell none or divide by zero.
 */
function evaluated(tokens: readonly AmountToken[]): WrittenNumber | null {
  let at = 0;
  const take = (...operators: string[]): string | null => {
    const token = tokens[at];
    if (token?.kind !== "operator" || !operators.includes(token.text)) {
      return null;
    }
    at += 1;
    return token.text;
  };
  const primary = (): WrittenNumber | null => {
    const token = tokens[at];
    if (token?.kind === "number") {
      at += 1;
      return {
        value: writtenNumber(token.text),
        exponent: -(token.text.split(".")[1]?.length ?? 0),
      };
    }
    if (take("(") === null) return null;
    const inner = sum();
    return take(")") === null ? null : inner;
  };
  const signed = (): WrittenNumber | null => {
    const sign = take("+", "-");
    if (sign === null) return primary();
    const operand = signed();
    return operand === null || sign === "+"
      ? operand
      : inContext({ ...operand, value: operand.value.negated() });
  };
  /** Operands joined by `operators`, left to right. */
  const joined =
    (operand: () => WrittenNumber | null, ...operators: string[]) =>
    (): WrittenNumber | null => {
      let left = operand();
      let operator: string | null;
      while (left !== null && (operator = take(...operators)) !== null) {
        const right = operand();
        left = right === null ? null : operated(left, operator, right);
      }
      return left;
    };
  const sum = joined(joined(signed, "*", "/"), "+", "-");
  const number = sum();
  return at === tokens.length ? number : null;
}

/**
 * `left operator right` as Python's `Decimal` computes it, or null for a
 * zero divisor. An exact result keeps the exponent Python gives it: the
 * smaller of the two for a sum, their sum for a product, and for a
 * quotient the dividend's less the divisor's where its digits allow
 * (`2000.00/2` is `1000.00`, `2000/2.0` is `1.00E+3`). Past 28 digits it
 * is rounded ({@link inContext}): `(1000.00/7)*7` is
 * `1000.000000000000000000000000`.
 */
function operated(
  left: WrittenNumber,
  operator: string,
  right: WrittenNumber,
): WrittenNumber | null {
  const smaller = Math.min(left.exponent, right.exponent);
  if (operator === "+") {
    return inContext({
      value: left.value.plus(right.value),
      exponent: smaller,
    });
  }
  if (operator === "-") {
    return inContext({
      value: left.value.minus(right.value),
      exponent: smaller,
    });
  }
  if (operator === "*") {
    return inContext({
      value: left.value.times(right.value),
      exponent: left.exponent + right.exponent,
    });
  }
  if (right.value.isZero()) return null;
  const value = pythonQuotient(left.value, right.value);
  if (!value.times(right.value).eq(left.value)) {
    return { value, exponent: value.e! - (PYTHON_DECIMAL_PRECISION - 1) };
  }
  const ideal = left.exponent - right.exponent;
  // The exponent of the quotient's last nonzero digit, as far as it allows.
  const last = value.isZero() ? ideal : value.e! - value.sd() + 1;
  return inContext({ value, exponent: Math.min(ideal, last) });
}

/**
 * `number` in Python's 28-digit context: a coefficient past 28 digits is
 * rounded half-even, and its exponent raised to match.
 */
function inContext({ value, exponent }: WrittenNumber): WrittenNumber {
  if (value.isZero() || value.e! - exponent < PYTHON_DECIMAL_PRECISION) {
    return { value, exponent };
  }
  const rounded = inPythonContext(value);
  return {
    value: rounded,
    exponent: rounded.e! - (PYTHON_DECIMAL_PRECISION - 1),
  };
}

/** An amount, `number_expr CURRENCY`, in `tokens`, or null. */
function writtenAmount(
  tokens: readonly AmountToken[],
): { number: WrittenNumber; currency: string } | null {
  const currency = tokens.at(-1);
  if (currency?.kind !== "currency") return null;
  const number = evaluated(tokens.slice(0, -1));
  return number === null ? null : { number, currency: currency.text };
}

/** A cost spec, `{…}` or `{{…}}`, once quoted labels are emptied. */
const COST_SPEC = /\{[^}]*\}+/gu;

/** The commodity that ends a posting's units, glued to the number or not. */
const UNITS_COMMODITY = /([A-Z][A-Z0-9'._-]*)[ \t]*$/u;

/** Units written plainly before their commodity, `-3` or `+ 1,000.5`: sign, whole part, places. */
const PLAIN_UNITS = /^[ \t]*([+-]?)[ \t]*(\d[\d,]*)(?:\.(\d*))?[ \t]*$/u;

/**
 * A posting line that writes a `@@` total: its account, the commodity it
 * writes and its units (null when not written plainly), and the total with
 * its currency and the decimal places a share of it is rounded to, the
 * CLI's `quantize(total)`: `2` for `1000.00`, and `-1`, tens, for the
 * `1.00E+3` that `2000/2.0` evaluates to.
 */
type WrittenTotalLine = {
  account: string;
  commodity: string;
  units: BigNumber | null;
  total: BigNumber;
  currency: string;
  places: number;
};

/**
 * The posting lines of `source`, an entry's text, that write a `@@` total,
 * in the entry's order. Quoted text and comments are not the line's price,
 * as the CLI's `split_total_price` reads it. A total written as arithmetic
 * or with a sign is evaluated as Beancount's parser, the CLI's fallback,
 * evaluates it ({@link evaluated}). Read only when plain,
 * `@@ (500.00 + 500.00) USD`, `@@ 2000/2 USD` and `@@ +1000.00 USD` gave
 * each lot the quantity share, `333.3333333333333333333333333`, where `bea`
 * reads `333.33`, `333.34`, `333.33`, and `333`, `334`, `333` for `2000/2`
 * (w31-routine/625).
 */
function writtenTotalLines(source: string | undefined): WrittenTotalLine[] {
  if (source === undefined) return [];
  const lines: WrittenTotalLine[] = [];
  for (const line of source.split(/\r?\n/u)) {
    const posting = POSTING_LINE.exec(line);
    if (posting === null) continue;
    const text = posting[2]!.replace(QUOTED_OR_COMMENT, (match) =>
      match.startsWith(";") ? "" : '""',
    );
    const at = text.lastIndexOf("@@");
    if (at === -1) continue;
    const tokens = amountTokens(text.slice(at + 2));
    const total = tokens === null ? null : writtenAmount(tokens);
    const units = text.slice(0, at).replace(COST_SPEC, " ");
    const commodity = UNITS_COMMODITY.exec(units);
    if (total === null || commodity === null) continue;
    const number = PLAIN_UNITS.exec(units.slice(0, commodity.index));
    lines.push({
      account: posting[1]!,
      commodity: commodity[1]!,
      units:
        number === null
          ? null
          : writtenNumber(`${number[1]}${number[2]}.${number[3] ?? ""}0`),
      total: total.number.value,
      currency: total.currency,
      places: -total.number.exponent,
    });
  }
  return lines;
}

/** One `@@` line's legs of a run, with the places its total is written with. */
type LineRun = TotalPriceRun & { places: number };

/** Whether `line` is written for `leg`: its account, commodity and price currency. */
function writesLeg(line: WrittenTotalLine, leg: JournalPostingPublic): boolean {
  return (
    line.account === leg.account &&
    line.commodity === leg.units.currency &&
    line.currency === leg.price?.currency
  );
}

/**
 * `run` split into the `@@` lines its legs were booked from, each with the
 * places its total is written with, or null when the entry's lines do not
 * account for it. Two lines of one account and commodity at one per-unit
 * price reach the journal as one run, their legs side by side, so the
 * total recovered over the run is one no line writes: `-3 VTI {} @@
 * 1000.00 USD` twice read `2000`, no line wrote it, and every lot took
 * `333.3333333333333333333333333` where `bea` reads `333.33`, `333.34`,
 * `333.33` on each line (w31-routine/624). The CLI groups the legs by
 * their line (`_total_price_share`), and the journal carries no line
 * numbers, so the lines are taken in the entry's order with the units each
 * writes, and the legs, in booking order, are dealt to them by cumulative
 * quantity. A line counts for the run when it has the run's sign and its
 * total over its units leads back to the run's price. `dealt` holds the
 * lines the entry's earlier runs took, so a later run of the same account
 * and price starts after them.
 */
function lineRuns(
  run: TotalPriceRun,
  lines: readonly WrittenTotalLine[],
  dealt: Set<WrittenTotalLine>,
): LineRun[] | null {
  const first = run.legs[0]!;
  const price = decimal(first.price?.number);
  const negative = decimal(first.units.number)?.isNegative();
  if (price === null || negative === undefined) return null;
  const written = lines.filter(
    (line) =>
      !dealt.has(line) &&
      writesLeg(line, first) &&
      line.units !== null &&
      !line.units.isZero() &&
      line.units.isNegative() === negative &&
      writtenTotal(price, line.units.abs())?.eq(line.total) === true,
  );
  const parts: LineRun[] = [];
  let legs: JournalPostingPublic[] = [];
  let units = new BigNumber(0);
  for (const leg of run.legs) {
    const line = written[parts.length];
    if (line === undefined) return null;
    legs.push(leg);
    units = units.plus(quantityOf(leg));
    const lineUnits = line.units!.abs();
    if (units.gt(lineUnits)) return null;
    if (units.eq(lineUnits)) {
      parts.push({
        ...priceRun(legs, line.total, lineUnits),
        places: line.places,
      });
      legs = [];
      units = new BigNumber(0);
    }
  }
  if (legs.length > 0) return null;
  for (const line of written.slice(0, parts.length)) dealt.add(line);
  return parts;
}

/**
 * The decimal places `run`'s total is written with, or null when no line
 * writes it: the line of the run's account and commodity whose `@@`
 * total is the run's, in the price's currency. Read for a run
 * {@link lineRuns} could not split, such as one whose units are written as
 * arithmetic.
 */
function writtenPlaces(
  lines: readonly WrittenTotalLine[],
  run: TotalPriceRun,
): number | null {
  const first = run.legs[0]!;
  const found = new Set(
    lines
      .filter((line) => writesLeg(line, first) && line.total.eq(run.total))
      .map((line) => line.places),
  );
  return found.size === 1 ? [...found][0]! : null;
}

/**
 * A cost a posting line writes as a total, once quoted labels are emptied:
 * the inside of a `{{…}}` spec, or of a compound `{… # …}` one.
 */
const TOTAL_COST_SPEC = /\{\{([^{}]*)\}\}|\{([^{}#]*#[^{}]*)\}/u;

/** A written total cost: `(total + per × units) ÷ units` per unit. */
type WrittenTotalCost = {
  per: BigNumber;
  total: BigNumber;
  currency: string;
};

/** A written number, its grouping commas dropped. */
function writtenNumber(text: string): BigNumber {
  return new BigNumber(text.replace(/,/gu, ""));
}

/**
 * The amount inside a total cost spec, or null when it states none: `T CUR`
 * inside `{{…}}`, or `P # T CUR` inside `{…}` with `P` left out read as
 * `0`, which booking adds nothing for. A date and a label may sit before or
 * after it, as Beancount's grammar allows, and either number may be
 * arithmetic or signed ({@link evaluated}). Read only when plain,
 * `{{(500.00 + 500.00) USD}}` stated no total, and a sale's basis
 * multiplied the divided cost back to `333.3333333333333333333333333`
 * where `bea` reads `333.33` (w31-routine/625).
 */
function totalCostAmount(
  inside: string,
  compound: boolean,
): WrittenTotalCost | null {
  const tokens = amountTokens(inside);
  if (tokens === null) return null;
  const parts: AmountToken[][] = [[]];
  for (const token of tokens) {
    if (token.kind === "comma") parts.push([]);
    else parts.at(-1)!.push(token);
  }
  const amounts = parts.filter(
    (part) =>
      part.length !== 1 ||
      (part[0]!.kind !== "date" && part[0]!.kind !== "label"),
  );
  if (amounts.length !== 1) return null;
  const amount = amounts[0]!;
  const hash = amount.findIndex((token) => token.kind === "hash");
  if (compound !== (hash !== -1)) return null;
  const total = writtenAmount(amount.slice(hash + 1));
  const per =
    hash > 0 ? evaluated(amount.slice(0, hash))?.value : new BigNumber(0);
  if (total === null || per === undefined) return null;
  return { per, total: total.number.value, currency: total.currency };
}

/**
 * Whether `posting` opened with a written total cost in `source`:
 * a line of the posting's account and commodity whose `{{T CUR}}`,
 * `{P # T CUR}` or `{# T CUR}` cost is in the cost's currency and books,
 * as booking divides it, `(T + P × units) ÷ units`, the posting's per-unit
 * cost. This is the CLI's `split_total_cost` read back.
 */
function writtenTotalCost(
  source: string,
  posting: JournalPostingPublic,
  cost: JournalCostPublic,
  costNumber: BigNumber,
  opened: BigNumber,
): boolean {
  for (const line of source.split(/\r?\n/u)) {
    const parsed = POSTING_LINE.exec(line);
    if (parsed === null || parsed[1] !== posting.account) continue;
    const text = parsed[2]!.replace(QUOTED_OR_COMMENT, (match) =>
      match.startsWith(";") ? "" : '""',
    );
    const spec = TOTAL_COST_SPEC.exec(text);
    if (spec === null) continue;
    const written = totalCostAmount(spec[1] ?? spec[2]!, spec[1] === undefined);
    if (written === null || written.currency !== cost.currency) continue;
    const booked = pythonQuotient(
      inPythonContext(
        written.total.plus(inPythonContext(written.per.times(opened))),
      ),
      opened,
    );
    if (
      UNITS_COMMODITY.exec(text.slice(0, spec.index))?.[1] ===
        posting.units.currency &&
      booked.eq(costNumber.abs())
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Record a lot opened by a `{{total}}` or `{per # total}` cost
 * ({@link writtenTotalCost}), for its later sales' basis
 * ({@link atCostPlaces}). An opening that states none records nothing, and
 * one added to a lot a plain opening made cannot be told apart from it, so
 * neither records.
 */
function recordTotalCost(
  totalCosts: Set<string>,
  bucketKey: string,
  source: string | undefined,
  posting: JournalPostingPublic,
  cost: JournalCostPublic,
  costNumber: BigNumber,
  heldBefore: BigNumber,
  units: BigNumber,
): void {
  if (!heldBefore.isZero() && !totalCosts.has(bucketKey)) return;
  const opened = units.abs();
  if (
    source !== undefined &&
    !opened.isZero() &&
    writtenTotalCost(source, posting, cost, costNumber, opened)
  ) {
    totalCosts.add(bucketKey);
  } else {
    totalCosts.delete(bucketKey);
  }
}

/**
 * The decimal places a reduction's amount at cost (a sale's basis, a
 * cover's proceeds) in a lot opened at a total cost is rounded to, or null
 * to multiply the cost back exactly, as the CLI's `_at_cost` gives it
 * (w1/631). Booking keeps only the per-unit quotient of a `{{total}}` or
 * `{per # total}` cost, and one that does not terminate runs to full
 * precision: `{300.00 # 10.00 USD}` over three units read a basis of
 * `909.9999999999999999999999999`. Each sale weighs that quotient times
 * its units unrounded, so the basis is that product, rounded only to keep
 * it level with the gain the sale books:
 *
 * - When a line of the sale's `source` leaves an amount in the cost
 *   currency to booking ({@link leavesAmountOpen}), the engine rounds the
 *   amount it fills in, and the basis is rounded the same way
 *   ({@link bookedPlaces}): three separate 1-unit sales of a
 *   `{{1000.00 USD}}` lot for `600.00` read `333.33` each, the basis behind
 *   the `-266.67` each one books. A sale written in whole numbers rounds
 *   nothing, so its gain books the full-precision
 *   `-266.6666666666666666666666667` and the basis stays unrounded beside
 *   it. Rounded where `{{1000 USD}}` was written, it read `333` and `267`
 *   per row (w1/632).
 * - When the sale writes every amount, the engine rounds none, and the
 *   basis is rounded to the most decimal places any of them is written
 *   with ({@link finestPlaces}): a gain written `-266.667` beside `600.00`
 *   reads `266.667`, not `266.67`.
 *
 * The journal does not say which amount booking filled in, so without the
 * sale's source the cost multiplies back. Sharing the total across
 * separate sales by running quantity read `333.34` for the middle one, a
 * `266.66` gain no posting holds (w1/622): only the legs of one `@@` line
 * meet in one booked gain ({@link totalShare}). A quotient that
 * terminates, or a cost written per unit, multiplies back exactly.
 */
function atCostPlaces(
  postings: readonly JournalPostingPublic[],
  cost: JournalCostPublic,
  source: string | undefined,
): number | null {
  if (source === undefined || !runsFullPrecision(cost.number)) return null;
  return leavesAmountOpen(source, postings, cost.currency)
    ? bookedPlaces(postings, cost.currency)
    : finestPlaces(postings, cost.currency);
}

/** A posting line that writes no number: its account, and a currency alone or nothing. */
const OPEN_POSTING_LINE =
  /^[ \t]+(?:[!*&#?%A-Z][ \t]+)?(\S+)(?:[ \t]+([A-Z][A-Z0-9'._-]*))?[ \t]*$/u;

/**
 * Whether a line of `source`, a transaction's text, leaves an amount in
 * `currency` for booking to fill in: a posting of that currency whose line
 * names its account bare (`Income:Gains`) or with the currency alone
 * (`Income:Gains USD`). Beancount marks the posting it fills
 * `__automatic__`, which the journal does not carry. A line that writes a
 * number, even one whose price or cost booking fills in, leaves none.
 */
function leavesAmountOpen(
  source: string,
  postings: readonly JournalPostingPublic[],
  currency: string,
): boolean {
  const accounts = new Set(
    postings
      .filter((posting) => posting.units.currency === currency)
      .map((posting) => posting.account),
  );
  return source.split(/\r?\n/u).some((line) => {
    const open = OPEN_POSTING_LINE.exec(
      line.replace(QUOTED_OR_COMMENT, (match) =>
        match.startsWith(";") ? "" : '""',
      ),
    );
    return (
      open !== null &&
      accounts.has(open[1]!) &&
      (open[2] === undefined || open[2] === currency)
    );
  });
}

/**
 * The most decimal places any of a transaction's amounts in `currency` is
 * written with, or null with none past the unit: where a sale that writes
 * every amount keeps its basis.
 */
function finestPlaces(
  postings: readonly JournalPostingPublic[],
  currency: string,
): number | null {
  let places = 0;
  for (const { units } of postings) {
    if (units.currency !== currency) continue;
    places = Math.max(places, units.number.split(".")[1]?.length ?? 0);
  }
  return places > 0 ? places : null;
}

/**
 * The decimal places a transaction's interpolated amounts in `currency`
 * were rounded to, or null when it rounded none: the fewest any of its
 * non-integer amounts in that currency is written with. Beancount rounds
 * to twice the largest tolerance those amounts infer
 * (`quantize_with_tolerance` on the entry's `__tolerances__`, which `bea`
 * reads). The journal does not mark the interpolated amount, but one the
 * engine rounded carries the quantum it rounded to, an
 * `inferred_tolerance_default` included (`*:0.001` books a whole-number
 * sale's gain `-266.667`), and one it left unrounded runs to full
 * precision and is passed over. One that falls a digit short of it
 * (`-33.3333333333333333333333333`, a cover of `{{1000 USD}}` at `300`)
 * has as many places as the basis beside it, so rounding there changes
 * nothing.
 */
function bookedPlaces(
  postings: readonly JournalPostingPublic[],
  currency: string,
): number | null {
  let places: number | null = null;
  for (const { units } of postings) {
    if (units.currency !== currency || runsFullPrecision(units.number)) {
      continue;
    }
    const fraction = units.number.split(".")[1]?.length ?? 0;
    if (fraction > 0) places = Math.min(places ?? fraction, fraction);
  }
  return places;
}

/** Whether `leg` continues the run `first` starts: one written posting's lots. */
function sameLeg(
  first: JournalPostingPublic,
  leg: JournalPostingPublic,
): boolean {
  const price = decimal(first.price?.number);
  const number = decimal(leg.price?.number);
  const units = decimal(first.units.number);
  const legUnits = decimal(leg.units.number);
  return (
    price !== null &&
    number !== null &&
    number.eq(price) &&
    leg.price!.currency === first.price!.currency &&
    leg.account === first.account &&
    leg.units.currency === first.units.currency &&
    units !== null &&
    legUnits !== null &&
    legUnits.isNegative() === units.isNegative() &&
    !!first.cost &&
    !!leg.cost
  );
}

/**
 * Whether a price has the digits a division leaves: Python's 28
 * significant ones, the engine's 29, or the engine's 28 decimal places
 * below 0.1. A shorter price, such as a written `@`, multiplies back
 * exactly.
 */
function runsFullPrecision(text: string): boolean {
  const [whole = "", fraction = ""] = text.replace(/^[+-]/, "").split(".");
  const digits = `${whole}${fraction}`.replace(/^0+/, "");
  return (
    digits.length >= PYTHON_DECIMAL_PRECISION ||
    fraction.length >= PYTHON_DECIMAL_PRECISION
  );
}

/**
 * The total `price` was divided from over `units`, or null when the price
 * multiplied back is already it. That total is the shortest number whose
 * quotient by the units is within one unit of the price's 28th significant
 * digit (or its 28th decimal place, the engine's last below 0.1), so
 * Python's quotient and the engine's longer one both lead back to it. The
 * window is about one unit in the total's own 27th digit, so a total
 * written with fewer digits is the only number in it.
 */
function writtenTotal(price: BigNumber, units: BigNumber): BigNumber | null {
  const product = price.times(units);
  const place = Math.max(
    (price.e ?? 0) - (PYTHON_DECIMAL_PRECISION - 1),
    -PYTHON_DECIMAL_PRECISION,
  );
  const tolerance = units.shiftedBy(place);
  const places = product.decimalPlaces() ?? 0;
  for (let scale = 0; scale < places; scale += 1) {
    const total = product.decimalPlaces(scale, BigNumber.ROUND_HALF_EVEN);
    if (total.minus(product).abs().lte(tolerance)) return total;
  }
  return null;
}

/**
 * What one reducing posting closed. The quantity is what the lot held, at
 * most: a posting can only close what was there.
 */
function closedLot(
  entry: JournalTransactionPublic,
  posting: JournalPostingPublic,
  { acquired, label }: { acquired: string | null; label: string | null },
  before: BigNumber,
  units: BigNumber,
): Sale {
  const quantity = BigNumber.min(before.abs(), units.abs());
  const sold = entry.date;
  // A lot dated after its sale was held for no known time, not a negative one.
  const known = acquired !== null && acquired <= sold ? acquired : null;
  return {
    entry,
    posting,
    left: quantity,
    quantity,
    acquired,
    label,
    heldDays: known === null ? null : heldDays(known, sold),
    longHeld: known === null ? null : heldLong(known, sold),
  };
}

/**
 * A row of `sale` on `date`, its own or that of an entry that takes it back,
 * from the units at their price and at their lot's cost. A sale out of a
 * long lot takes the price as proceeds and the cost as basis; a cover into a
 * short one swaps them, so the opening cost is the proceeds. A `@@` total is
 * shared as `_total_price_share` shares it for the CLI ({@link totalShare}),
 * and the amount at cost of a lot opened at a total cost is rounded to
 * {@link atCostPlaces}.
 */
function gainsRow(
  date: string,
  sale: Sale,
  quantity: BigNumber,
  [atPrice, atCost]: [BigNumber, BigNumber],
): GainsRow {
  const { account, units, cost } = sale.posting;
  const covers = new BigNumber(units.number).gt(0);
  const [proceeds, basis] = covers ? [atCost, atPrice] : [atPrice, atCost];
  const { currency } = cost!;
  return {
    account,
    commodity: units.currency,
    acquired: sale.acquired,
    label: sale.label,
    sold: date,
    held_days: sale.heldDays,
    long_held: sale.longHeld,
    quantity: { number: plain(quantity), currency: units.currency },
    proceeds: { number: plain(proceeds), currency },
    basis: { number: plain(basis), currency },
    gain: {
      number: plain(inPythonContext(proceeds.minus(basis))),
      currency,
    },
  };
}
