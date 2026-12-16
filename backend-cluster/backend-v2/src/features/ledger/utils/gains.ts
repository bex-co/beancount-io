import BigNumber from "bignumber.js";
import { BadUserInputError, echoValue } from "@/shared/errors";
import { toCalendarDate } from "./directive-date";
import { accountPredicate } from "./account-matcher";
import {
  inPythonContext,
  plain,
  PYTHON_DECIMAL_PRECISION,
  pythonQuotient,
} from "./python-decimal";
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
 * own-account transfers are such reductions, offset in the same transaction
 * by the same commodity coming back in. Any other one — a sale to cash
 * written without `@` — still booked its gain, so it is listed in
 * `unpriced_reductions` by its entry hash rather than dropped (w1/308).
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
 * `lots_dated_after_sale` names the sale (w1/551, the CLI's w1/549). No
 * quotes are read, so every figure is booked arithmetic, rounded as the
 * CLI's `Decimal` arithmetic rounds it, and a `@@` sale's proceeds are its
 * written total, which its lots share so that they sum to it
 * ({@link totalShare}), as is the basis of a lot opened at a `{{total}}`
 * cost. Number strings are normalized rather than scale-preserved, as in
 * holdings.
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
 * A lot reduction the rows leave out for want of a price. The CLI names its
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

/** A number from the journal, or null when it is not one (an unresolved cost). */
function decimal(text: string | undefined | null): BigNumber | null {
  if (text === undefined || text === null || text === "") return null;
  const value = new BigNumber(text);
  return value.isFinite() ? value : null;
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
 * it is neither, as `offsetInEntry` already holds for the same-transaction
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
  account: string | undefined;
  roots: readonly string[];
  start: string | null;
  end: string | null;
  /** Source text by entry hash, for {@link unevenTotalEntries}' entries. */
  sources?: ReadonlyMap<string, string>;
};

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
 * or null without one; like `start`/`end` and `account`, it narrows the
 * rows and never the inventory.
 */
export function composeGains(params: GainsParams): GainsResult {
  const { transactions, window, account, roots, start, end, sources } = params;
  const inScope = accountPredicate(account, roots);
  const rows: GainsRow[] = [];
  const unpriced: UnpricedReduction[] = [];
  const datedAfter: LotDatedAfterSale[] = [];
  const held = new Map<string, Map<string, HeldLot>>();
  // Each account's net units of a commodity per cost currency. `"NONE"`
  // booking matches no lot: a sale written `{100 USD}` names no lot date
  // (the journal dates it on its own day, as Beancount does, or answers `""`
  // from a ledger service before w31-routine/260), so it runs against no held lot of
  // its own key, only against this net, at the cost the engine balanced it
  // and booked its gain at (w1/323).
  const nets = new Map<string, BigNumber>();
  // Each lot bucket opened by a `{{total}}` cost: the written total, the
  // units it was divided over, and how much of it reductions have taken.
  // The journal carries only the divided per-unit cost, so without the
  // total a sale's basis carries the quotient's residue (1000.00 over
  // three units read 999.999...9), as {@link totalShare} already avoids
  // for `@@` proceeds.
  const costBuckets = new Map<string, TotalPrice>();
  for (const entry of [...transactions].reverse()) {
    // The engine could not book it, so no lot moved (the journal lists it
    // only so it can be fixed).
    if (entry.not_booked === true) continue;
    const reported = isReported(entry, { window, start, end });
    const source = sources?.get(entry.entry_hash);
    const shares = totalPriceShares(entry.postings, source);
    for (const posting of entry.postings) {
      const units = decimal(posting.units.number);
      const cost = posting.cost;
      const costNumber = decimal(cost?.number);
      if (units === null || !cost || costNumber === null) continue;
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
      if (!runsAgainst(before, units) && runsAgainst(net, units)) {
        const named = namedLot(
          lots.values(),
          currency,
          cost,
          costNumber,
          units,
        );
        acquired = named === null || named.date === "" ? null : named.date;
        if (named !== null) label = named.label ?? null;
        before = net;
      }
      if (after.isZero()) lots.delete(key);
      else lots.set(key, { currency, cost, number: costNumber, units: after });
      if (opening) {
        recordTotalCost(
          costBuckets,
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
      // Taken here, before the reported and account checks below can skip
      // the row: the lot is consumed either way, and a later sale's share
      // of the total depends on what this one took.
      const bucket = costBuckets.get(bucketKey);
      const costShare = bucket === undefined ? undefined : { ...bucket };
      if (bucket !== undefined) {
        bucket.earlier = bucket.earlier.plus(
          BigNumber.min(before.abs(), units.abs()),
        );
      }
      if (!reported) continue;
      if (!inScope(posting.account)) continue;
      if (!posting.price) {
        if (!offsetInEntry(entry.postings, posting.units.currency, units)) {
          unpriced.push({
            date: entry.date,
            entry_hash: entry.entry_hash,
            account: posting.account,
            commodity: posting.units.currency,
            acquired,
            label,
            quantity: {
              number: plain(BigNumber.min(before.abs(), units.abs())),
              currency: posting.units.currency,
            },
            cost: { number: plain(costNumber), currency: cost.currency },
          });
        }
        continue;
      }
      const row = closedLot(
        posting,
        cost,
        { acquired, label },
        entry.date,
        before,
        units,
        shares.get(posting),
        costShare,
      );
      if (row === null) continue;
      rows.push(row);
      if (acquired !== null && acquired > entry.date) {
        datedAfter.push({
          date: entry.date,
          entry_hash: entry.entry_hash,
          account: posting.account,
          commodity: posting.units.currency,
          acquired,
          label,
        });
      }
    }
  }
  return {
    rows,
    totals: bucketTotals(rows),
    unpriced_reductions: unpriced,
    lots_dated_after_sale: datedAfter,
  };
}

/**
 * Whether the transaction takes the reduced commodity back in — a split
 * (the old lot out, the new one in) or an own-account transfer (one
 * account out, another in) — rather than selling it, as
 * `_offset_in_entry` decides for the CLI.
 */
function offsetInEntry(
  postings: readonly JournalPostingPublic[],
  currency: string,
  units: BigNumber,
): boolean {
  return postings.some((other) => {
    const number = decimal(other.units.number);
    return (
      number !== null &&
      other.units.currency === currency &&
      !number.isZero() &&
      number.gt(0) !== units.gt(0)
    );
  });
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
 * and its legs' units add up to that posting's.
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
    const quantities = legs.map(
      (leg) => decimal(leg.units.number)?.abs() ?? new BigNumber(0),
    );
    const units = quantities.reduce(
      (sum, quantity) => sum.plus(quantity),
      new BigNumber(0),
    );
    const total = writtenTotal(price, units);
    if (total === null) continue;
    const divides = quantities.every((quantity) => {
      // Python flags the product or the quotient inexact when it rounds.
      const product = total.times(quantity);
      return (
        inPythonContext(product).eq(product) &&
        pythonQuotient(product, units).times(units).eq(product)
      );
    });
    runs.push({ legs, total, units, divides });
  }
  return runs;
}

/**
 * Each lot's share of the `@@` total its posting states. `source` is the
 * entry's text, read only for a run whose lots the total does not divide
 * ({@link unevenTotalEntries}).
 */
function totalPriceShares(
  postings: readonly JournalPostingPublic[],
  source: string | undefined,
): Map<JournalPostingPublic, TotalPrice> {
  const shares = new Map<JournalPostingPublic, TotalPrice>();
  for (const run of totalPriceRuns(postings)) {
    const { total, units } = run;
    const places = run.divides ? null : writtenPlaces(source, run);
    let earlier = new BigNumber(0);
    for (const leg of run.legs) {
      shares.set(leg, { total, units, earlier, places });
      earlier = earlier.plus(decimal(leg.units.number)?.abs() ?? 0);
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
 * takes the odd cent: `333.33`, `333.34`, `333.33`. Without those places
 * (no line in the entry's text writes the total plainly) the share stays
 * `total × quantity ÷ units`.
 */
function totalShare(
  { total, units, earlier, places }: TotalPrice,
  quantity: BigNumber,
): BigNumber {
  const through = (running: BigNumber) =>
    pythonQuotient(inPythonContext(total.times(running)), units);
  if (places === null) return through(quantity);
  const rounded = (running: BigNumber) =>
    through(running).decimalPlaces(places, BigNumber.ROUND_HALF_EVEN);
  return rounded(earlier.plus(quantity)).minus(rounded(earlier));
}

/**
 * Entries whose source the report reads for a written total's places,
 * which the journal does not carry: `1000.00` and `1000` divide into the
 * same per-unit price. A sale entry counts when its rows take a share of
 * a `@@` total its lots do not divide, and only inside the report's
 * window, sale dates and account, so most reports read none. An opening
 * entry counts when one of its postings carries a full-precision cost —
 * a `{{total}}` divided over its units — whatever the window, as the
 * inventory is followed from the first transaction.
 */
export function unevenTotalEntries(
  params: Omit<GainsParams, "sources">,
): string[] {
  const { transactions, window, account, roots, start, end } = params;
  const inScope = accountPredicate(account, roots);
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

/** A plain `@@` total, `1,000.00 USD` or `1000.00USD`: whole part, places, currency. */
const PLAIN_TOTAL = /^(\d[\d,]*)(?:\.(\d*))?[ \t]*(\S+)$/u;

/** A cost spec, `{…}` or `{{…}}`, once quoted labels are emptied. */
const COST_SPEC = /\{[^}]*\}+/gu;

/** The commodity that ends a posting's units, glued to the number or not. */
const UNITS_COMMODITY = /([A-Z][A-Z0-9'._-]*)[ \t]*$/u;

/**
 * The decimal places `run`'s total is written with in `source`, its
 * entry's text, or null when no line writes it plainly: the line of the
 * run's account and commodity whose `@@` total is the run's, in the
 * price's currency. Quoted text and comments are not the line's price, as
 * the CLI's `split_total_price` reads it. A total written as arithmetic is
 * left to the quantity share.
 */
function writtenPlaces(
  source: string | undefined,
  run: TotalPriceRun,
): number | null {
  if (source === undefined) return null;
  const first = run.legs[0]!;
  const found = new Set<number>();
  for (const line of source.split(/\r?\n/u)) {
    const posting = POSTING_LINE.exec(line);
    if (posting === null || posting[1] !== first.account) continue;
    const text = posting[2]!.replace(QUOTED_OR_COMMENT, (match) =>
      match.startsWith(";") ? "" : '""',
    );
    const at = text.lastIndexOf("@@");
    if (at === -1) continue;
    const total = PLAIN_TOTAL.exec(text.slice(at + 2).trim());
    if (total === null || total[3] !== first.price!.currency) continue;
    const [, whole, fraction = ""] = total;
    const number = new BigNumber(`${whole!.replace(/,/gu, "")}.${fraction}0`);
    const units = text.slice(0, at).replace(COST_SPEC, " ");
    if (
      number.eq(run.total) &&
      UNITS_COMMODITY.exec(units)?.[1] === first.units.currency
    ) {
      found.add(fraction.length);
    }
  }
  return found.size === 1 ? [...found][0]! : null;
}

/** A `{{total}}` cost spec, once quoted labels are emptied. */
const TOTAL_COST_SPEC = /\{\{\s*([^{}]*?)\s*\}\}/u;

/**
 * The `{{total}}` `posting` opened with in `source`, as its value and
 * written decimal places, or null when no line writes it plainly: the
 * line of the posting's account and commodity whose plain total, divided
 * by the opening's units, is the posting's cost — the CLI's
 * `split_total_cost` read back, its written places included. A total
 * written as arithmetic is left to the multiplied-back cost.
 */
function writtenTotalCost(
  source: string,
  posting: JournalPostingPublic,
  cost: JournalCostPublic,
  costNumber: BigNumber,
  opened: BigNumber,
): { total: BigNumber; places: number } | null {
  const found = new Set<string>();
  let result: { total: BigNumber; places: number } | null = null;
  for (const line of source.split(/\r?\n/u)) {
    const parsed = POSTING_LINE.exec(line);
    if (parsed === null || parsed[1] !== posting.account) continue;
    const text = parsed[2]!.replace(QUOTED_OR_COMMENT, (match) =>
      match.startsWith(";") ? "" : '""',
    );
    const spec = TOTAL_COST_SPEC.exec(text);
    if (spec === null) continue;
    const total = PLAIN_TOTAL.exec(spec[1]!.split(",")[0]!.trim());
    if (total === null || total[3] !== cost.currency) continue;
    const [, whole, fraction = ""] = total;
    const value = new BigNumber(`${whole!.replace(/,/gu, "")}.${fraction}0`);
    const units = text.slice(0, spec.index);
    if (
      UNITS_COMMODITY.exec(units)?.[1] === posting.units.currency &&
      pythonQuotient(value, opened).eq(costNumber.abs())
    ) {
      found.add(`${value.toFixed()}|${fraction.length}`);
      result = { total: value, places: fraction.length };
    }
  }
  return found.size === 1 ? result : null;
}

/**
 * Record the `{{total}}` a lot bucket opened with, for its later sales'
 * basis. The total counts only as {@link writtenTotalCost} finds it: in
 * the cost's currency, divided by the opening's units the cost itself.
 * An opening that states none leaves no bucket to share from, and one
 * added to a bucket a plain opening made cannot be told apart from it,
 * so neither records.
 */
function recordTotalCost(
  buckets: Map<string, TotalPrice>,
  bucketKey: string,
  source: string | undefined,
  posting: JournalPostingPublic,
  cost: JournalCostPublic,
  costNumber: BigNumber,
  heldBefore: BigNumber,
  units: BigNumber,
): void {
  const existing = heldBefore.isZero() ? undefined : buckets.get(bucketKey);
  if (!heldBefore.isZero() && existing === undefined) return;
  const opened = units.abs();
  const found =
    source === undefined || opened.isZero()
      ? null
      : writtenTotalCost(source, posting, cost, costNumber, opened);
  if (found === null) {
    buckets.delete(bucketKey);
    return;
  }
  if (existing === undefined) {
    buckets.set(bucketKey, {
      total: found.total,
      units: opened,
      earlier: new BigNumber(0),
      places: found.places,
    });
  } else {
    existing.total = existing.total.plus(found.total);
    existing.units = existing.units.plus(opened);
    existing.places = Math.max(existing.places ?? 0, found.places);
  }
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
 * What one priced reducing posting closed, or null when its price is in
 * another currency than the cost, whose difference would carry no single
 * currency, or has no number. A sale
 * out of a long lot takes the price as proceeds and the cost as basis; a
 * cover into a short one swaps them, so the opening cost is the proceeds.
 * The quantity is what the lot held, at most: a posting can only close
 * what was there. A `@@` total is shared as `_total_price_share` shares it
 * for the CLI ({@link totalShare}).
 */
function closedLot(
  posting: JournalPostingPublic,
  cost: JournalCostPublic,
  { acquired, label }: { acquired: string | null; label: string | null },
  sold: string,
  before: BigNumber,
  units: BigNumber,
  share: TotalPrice | undefined,
  costShare: TotalPrice | undefined,
): GainsRow | null {
  const price = posting.price;
  const priceNumber = decimal(price?.number);
  if (!price || priceNumber === null) return null;
  if (price.currency !== cost.currency) return null;
  const quantity = BigNumber.min(before.abs(), units.abs());
  const atPrice =
    share === undefined
      ? inPythonContext(quantity.times(priceNumber))
      : totalShare(share, quantity);
  const atCost =
    costShare === undefined
      ? inPythonContext(quantity.times(cost.number))
      : totalShare(costShare, quantity);
  const [proceeds, basis] = before.gt(0)
    ? [atPrice, atCost]
    : [atCost, atPrice];
  // A lot dated after its sale was held for no known time, not a negative one.
  const known = acquired !== null && acquired <= sold ? acquired : null;
  return {
    account: posting.account,
    commodity: posting.units.currency,
    acquired,
    label,
    sold,
    held_days: known === null ? null : heldDays(known, sold),
    long_held: known === null ? null : heldLong(known, sold),
    quantity: { number: plain(quantity), currency: posting.units.currency },
    proceeds: { number: plain(proceeds), currency: cost.currency },
    basis: { number: plain(basis), currency: cost.currency },
    gain: {
      number: plain(inPythonContext(proceeds.minus(basis))),
      currency: cost.currency,
    },
  };
}
