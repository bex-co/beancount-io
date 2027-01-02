import type { DirectiveJson } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";
import type { PriceMap } from "./price-map";
import {
  FlowLots,
  isFlowAccount,
  LotInventory,
  parseConversion,
  unvaluedOn,
  type Conversion,
  type UnvaluedDay,
} from "./lot-inventory";
import { utcDate } from "./utc-date";
import { localTodayStr } from "./plugins";
import {
  END_OF_YEAR,
  fiscalYearBegin,
  fiscalYearEndOf,
  hasFiscalQuarters,
  monthInFiscalQuarter,
  unreadableFiscalYearEndRefusal,
  type FiscalYearEnd,
  type FiscalYearEndOption,
} from "./fiscal-year";

export interface DateBalance {
  date: string;
  balance: Record<string, string>;
  /**
   * Present only when a currency conversion left an amount unconverted on a
   * day before its pair's first price. A pair with no price at any date is
   * not listed: no day of it is too early.
   */
  missing_price_dates?: MissingPriceDate[];
}

/**
 * A day an amount in a row stayed in `from` because the first price that
 * reaches `to`, on `first_price_date`, is later: an income or expenses
 * posting's own date, or for a balance the day it was valued on, its row's
 * end or today inside the interval that holds it. Units held at a cost are
 * also reached through their cost currency. `bea`'s `missing_price_dates`
 * shape, with the day the pair's prices start (w31-routine/480).
 */
interface MissingPriceDate {
  from: string;
  to: string;
  date: string;
  first_price_date: string;
}

export interface DateBalanceWithAccounts extends DateBalance {
  account_balances: Record<string, Record<string, string>>;
}

/** Fava's `_INTERVALS`: the calendar groupings, each also spelled `-ly`. */
type CalendarIntervalKey =
  | "year"
  | "yearly"
  | "quarter"
  | "quarterly"
  | "month"
  | "monthly"
  | "week"
  | "weekly"
  | "day"
  | "daily";

/**
 * Every interval name a report accepts. The two fiscal ones exist only for a
 * ledger whose `fiscal-year-end` is not `12-31` ({@link resolveInterval}).
 */
export type IntervalKey =
  CalendarIntervalKey | "fiscal_year" | "fiscal_quarter";

// --- date helpers (UTC, deterministic; no timezone drift) -------------------

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split("-").map((n) => Number.parseInt(n, 10));
  return [y, m, d];
}
function iso(y: number, m: number, d: number): string {
  const pad = (n: number, width: number): string =>
    String(n).padStart(width, "0");
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
}
/** The first of a month, `month` counted on from January of `year`. */
function firstOfMonth(year: number, month: number): string {
  const yearDelta = Math.floor((month - 1) / 12);
  return iso(year + yearDelta, month - yearDelta * 12, 1);
}
function addDays(isoDate: string, days: number): string {
  const [y, m, d] = parts(isoDate);
  const dt = utcDate(y, m - 1, d);
  dt.setUTCDate(dt.getUTCDate() + days);
  return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
/** Days from 1970-01-01, negative before it. */
function epochDay(isoDate: string): number {
  const [y, m, d] = parts(isoDate);
  return Math.round(utcDate(y, m - 1, d).getTime() / 86_400_000);
}
/** Months from January of year 0. */
function monthIndex(isoDate: string): number {
  const [y, m] = parts(isoDate);
  return y * 12 + m - 1;
}

interface Interval {
  /** The canonical name, for a refusal. */
  name: string;
  getPrev(isoDate: string): string;
  getNext(isoDate: string): string;
  /**
   * The number of the interval holding `isoDate`: consecutive intervals have
   * consecutive numbers, so a span's count is a subtraction
   * ({@link intervalCount}) rather than a walk.
   */
  ordinal(isoDate: string): number;
}

const INTERVALS: Record<string, Interval> = {
  year: {
    name: "year",
    getPrev: (s) => iso(parts(s)[0], 1, 1),
    getNext: (s) => iso(parts(s)[0] + 1, 1, 1),
    ordinal: (s) => parts(s)[0],
  },
  quarter: {
    name: "quarter",
    // The containing quarter includes its first month: Fava floors with
    // `(month - 1) // 3 * 3 + 1`, so April 1 opens Q2 rather than rounding a
    // report back into an empty Q1 (w6/011).
    getPrev: (s) => {
      const [y, m] = parts(s);
      for (const i of [10, 7, 4]) if (m >= i) return iso(y, i, 1);
      return iso(y, 1, 1);
    },
    getNext: (s) => {
      const [y, m] = parts(s);
      for (const i of [4, 7, 10]) if (m < i) return iso(y, i, 1);
      return iso(y + 1, 1, 1);
    },
    ordinal: (s) => Math.floor(monthIndex(s) / 3),
  },
  month: {
    name: "month",
    getPrev: (s) => {
      const [y, m] = parts(s);
      return iso(y, m, 1);
    },
    getNext: (s) => {
      const [y, m] = parts(s);
      const month = (m % 12) + 1;
      const year = y + (m + 1 > 12 ? 1 : 0);
      return iso(year, month, 1);
    },
    ordinal: monthIndex,
  },
  week: {
    name: "week",
    getPrev: (s) => {
      const [y, m, d] = parts(s);
      const mondayBased = (utcDate(y, m - 1, d).getUTCDay() + 6) % 7;
      return addDays(s, -mondayBased);
    },
    getNext: (s) => {
      const [y, m, d] = parts(s);
      const mondayBased = (utcDate(y, m - 1, d).getUTCDay() + 6) % 7;
      return addDays(s, 7 - mondayBased);
    },
    // 1970-01-01 is a Thursday, three days into the week Monday opens.
    ordinal: (s) => Math.floor((epochDay(s) + 3) / 7),
  },
  day: {
    name: "day",
    getPrev: (s) => s,
    getNext: (s) => addDays(s, 1),
    ordinal: epochDay,
  },
};

/**
 * Fava's `FiscalYear(fye)`: each period starts on the day after the fiscal
 * year end, `04-01` for `03-31`.
 */
function fiscalYearInterval(fye: FiscalYearEnd): Interval {
  const begin = (s: string, years: number): string => {
    const [year, month, day] = parts(s);
    const first = fiscalYearBegin(fye, { year, month, day });
    return iso(first.year + years, first.month, first.day);
  };
  return {
    name: "fiscal_year",
    getPrev: (s) => begin(s, 0),
    getNext: (s) => begin(s, 1),
    ordinal: (s) => parts(begin(s, 0))[0],
  };
}

/**
 * Fava's `FiscalQuarter(fye)`: three-month periods counted from the first
 * month of the fiscal year, so `06-30` opens them in July, October, January
 * and April.
 */
function fiscalQuarterInterval(fye: FiscalYearEnd): Interval {
  const begin = (s: string, months: number): string => {
    const [year, month] = parts(s);
    return firstOfMonth(
      year,
      month - monthInFiscalQuarter(fye, month) + months,
    );
  };
  return {
    name: "fiscal_quarter",
    getPrev: (s) => begin(s, 0),
    getNext: (s) => begin(s, 3),
    // Each quarter opens three months after the last.
    ordinal: (s) => Math.floor(monthIndex(begin(s, 0)) / 3),
  };
}

/**
 * Canonical interval for every accepted calendar spelling. An explicit map —
 * NOT an `ly`-suffix strip, which turns "daily" into "dai" and silently
 * degraded daily series to monthly. `Record<CalendarIntervalKey, …>` makes
 * the compiler enforce that every union member is covered.
 */
const INTERVAL_ALIASES: Record<CalendarIntervalKey, Interval> = {
  year: INTERVALS.year,
  yearly: INTERVALS.year,
  quarter: INTERVALS.quarter,
  quarterly: INTERVALS.quarter,
  month: INTERVALS.month,
  monthly: INTERVALS.month,
  week: INTERVALS.week,
  weekly: INTERVALS.week,
  day: INTERVALS.day,
  daily: INTERVALS.day,
};

/**
 * Whether Fava 1.31's `get_interval(value, fye)` finds an interval for
 * `value` at all: a calendar name in any case, or `fiscal_year` for a year
 * that does not end on 12-31 and `fiscal_quarter` for one that also starts on
 * a month's first day. A budget's interval is read so (w31-routine/449); a
 * report's, by {@link resolveInterval}, which refuses the rest in words.
 */
export function isFavaInterval(value: string, fye: FiscalYearEnd): boolean {
  const name = value.toLowerCase();
  if (Object.hasOwn(INTERVAL_ALIASES, name)) return true;
  if (fye.month === END_OF_YEAR.month && fye.day === END_OF_YEAR.day) {
    return false;
  }
  return (
    name === "fiscal_year" ||
    (name === "fiscal_quarter" && hasFiscalQuarters(fye))
  );
}

/**
 * Port of Fava 1.31's `get_interval(value, fye)`. `fiscalYearEnd` is the
 * ledger's `fiscal-year-end` option as `MM-DD`, or why it cannot be read.
 */
function resolveInterval(
  key: IntervalKey,
  fiscalYearEnd?: FiscalYearEndOption,
): Interval {
  // Interval keys come from request params, so any string can arrive. Fava
  // lowercases a name before choosing (`fava/util/date.py`), which makes
  // `Daily` the daily interval rather than an unknown one (w6/012). Only own
  // keys count — `constructor` is not an interval — and anything else refuses
  // (w23-routine/159): the old monthly fallback answered `interval=BOGUS` with monthly
  // buckets, no error. `""` still means unset (the dashboard's unset spelling,
  // as for `time`), resolving to the monthly default.
  const name = String(key).toLowerCase();
  if (name === "") return INTERVALS.month;
  if (Object.hasOwn(INTERVAL_ALIASES, name)) {
    return INTERVAL_ALIASES[name as CalendarIntervalKey];
  }
  if (name !== "fiscal_year" && name !== "fiscal_quarter") {
    throw new BadUserInputError(
      `Unsupported interval "${String(key)}": pass day, week, month, quarter, or year (each also accepts its -ly spelling), or fiscal_year or fiscal_quarter on a ledger with a fiscal-year-end option.`,
    );
  }
  const calendar = name === "fiscal_year" ? "year" : "quarter";
  // An option that does not parse leaves Fava the calendar year, and names
  // no period to group by; `bea` refuses, citing it (w31-routine/326).
  const unreadable = unreadableFiscalYearEndRefusal(
    fiscalYearEnd,
    `the periods interval "${String(key)}" groups by are undefined`,
    `pass ${calendar}`,
  );
  if (unreadable !== undefined) throw new BadUserInputError(unreadable);
  // Fava offers the fiscal intervals only for a year that does not end on
  // 12-31, and fiscal quarters only for one that starts on a month's first
  // day; there it falls back to monthly, and hosted refuses (w31-routine/222).
  const fye = fiscalYearEndOf(fiscalYearEnd);
  if (fye.month === END_OF_YEAR.month && fye.day === END_OF_YEAR.day) {
    throw new BadUserInputError(
      `Unsupported interval "${String(key)}": this ledger's fiscal year is the calendar year. Set the fiscal-year-end option (custom "fava-option" "fiscal-year-end" "MM-DD") to group by fiscal periods, or pass ${calendar}.`,
    );
  }
  if (name === "fiscal_year") return fiscalYearInterval(fye);
  if (!hasFiscalQuarters(fye)) {
    throw new BadUserInputError(
      `Unsupported interval "${String(key)}": a fiscal year ending ${String(fiscalYearEnd)} does not start on the first of a month, so it has no quarters. Pass fiscal_year or month.`,
    );
  }
  return fiscalQuarterInterval(fye);
}

export interface DateRange {
  begin: string;
  end: string; // exclusive
  endInclusive: string;
}

/** Fava's `date.max`: no engine date exists past it. */
const MAX_DATE = "9999-12-31";

/**
 * Fava's every `get_next` catches the year-10000 overflow and saturates at
 * `date.max`. Without that, a step past New Year 10000 builds "10000-01-01",
 * which sorts before every four-digit year and spun the range loop below to
 * its old guard, emitting garbage ranges — so saturate here, where every step
 * passes. A plain `next > MAX_DATE` cannot see it (`"10000-…" < "9999-…"`
 * lexicographically), hence the length check.
 */
function saturate(date: string): string {
  return date.length > MAX_DATE.length || date > MAX_DATE ? MAX_DATE : date;
}

/**
 * Faithful port of fava's `dateranges(first, last, interval, complete)`
 * (`fava/util/date.py::interval_ends`). With `complete` (the default, matching
 * the unfiltered `FilteredLedger.interval_ranges` where `complete = not
 * date_range`) the first/last intervals are rounded out to their natural
 * boundaries (`get_prev(first)` … a trailing `get_next`). With `complete=false`
 * — the case Fava uses when a `time` filter sets a `date_range` — the sequence
 * starts EXACTLY at `firstDate` and ends EXACTLY at `lastDate`, with interior
 * boundaries at each interval step. This boundary difference is why a
 * `time`-filtered report's intervals span `[begin, end)` rather than the
 * transaction span. `fiscalYearEnd` (`MM-DD`) defines the fiscal intervals.
 */
export function intervalRanges(
  firstDate: string,
  lastDate: string,
  key: IntervalKey,
  complete = true,
  fiscalYearEnd?: FiscalYearEndOption,
): DateRange[] {
  return rangesBetween(
    firstDate,
    lastDate,
    resolveInterval(key, fiscalYearEnd),
    complete,
  );
}

/**
 * The most intervals a report's series may hold: ten years of days, which any
 * ten calendar years fit (3,653 at most). Every report reads one row per
 * interval in each of its series, and backend-v2 resolves each row, so the
 * work grows with the count. Before, `interval=day` over 1980-2020 (14,611
 * days) held the API for 12 s in production, and past a 100,000-step loop
 * guard the last row silently covered every remaining year (w31-routine/392). The
 * limit is 70 years of weeks and three centuries of months.
 */
export const MAX_REPORT_INTERVALS = 3_660;

/**
 * The intervals `rangesBetween` cuts `[firstDate, lastDate)` into, counted
 * without walking them: one for each interval that holds a day of the span,
 * whether the ends are rounded out (`complete`) or not.
 */
function intervalCount(
  firstDate: string,
  lastDate: string,
  interval: Interval,
): number {
  if (firstDate >= lastDate) return 0;
  return (
    interval.ordinal(addDays(lastDate, -1)) - interval.ordinal(firstDate) + 1
  );
}

function tooManyIntervals(
  firstDate: string,
  lastDate: string,
  interval: Interval,
): BadUserInputError {
  const count = (n: number) => n.toLocaleString("en-US");
  return new BadUserInputError(
    `Too many intervals: "${interval.name}" splits ${firstDate} through ${addDays(lastDate, -1)} into ${count(intervalCount(firstDate, lastDate, interval))} intervals, and a report holds at most ${count(MAX_REPORT_INTERVALS)} (ten years of days). Pass a coarser interval or a shorter time.`,
  );
}

/**
 * {@link intervalRanges} for an interval already resolved. Callers resolve the
 * key before any early return, so an unknown name refuses even when the span
 * is empty (w31-routine/307). A span of more than {@link MAX_REPORT_INTERVALS} is
 * refused before any range is built (w31-routine/392).
 */
function rangesBetween(
  firstDate: string,
  lastDate: string,
  interval: Interval,
  complete: boolean,
): DateRange[] {
  if (firstDate >= lastDate && firstDate !== lastDate) return [];
  if (intervalCount(firstDate, lastDate, interval) > MAX_REPORT_INTERVALS) {
    throw tooManyIntervals(firstDate, lastDate, interval);
  }
  const ends: string[] = [];
  // `interval_ends`: current = get_prev(begin) if complete else begin.
  let current = complete ? interval.getPrev(firstDate) : firstDate;
  while (current < lastDate) {
    // The count above is what this loop walks; a series it missed is refused
    // too, never cut short into a last row that covers the rest.
    if (ends.length === MAX_REPORT_INTERVALS) {
      throw tooManyIntervals(firstDate, lastDate, interval);
    }
    ends.push(current);
    current = saturate(interval.getNext(current));
  }
  // Final yielded end: `current if complete else end`.
  ends.push(complete ? current : lastDate);
  const ranges: DateRange[] = [];
  for (let i = 0; i + 1 < ends.length; i += 1) {
    ranges.push({
      begin: ends[i],
      end: ends[i + 1],
      endInclusive: addDays(ends[i + 1], -1),
    });
  }
  return ranges;
}

/**
 * The default (no-`time`-filter) chart span, matching Fava's `FilteredLedger`
 * (`ledger.py`): the first date is the earliest **Transaction** date, and the
 * last date is the latest **Transaction or Price** date **+ 1 day**. Other
 * directive types (`open`/`close`/`commodity`/`balance`, and old seed `price`s
 * that precede any transaction) must NOT widen the span — otherwise a
 * `1792-01-01 commodity USD` or a `2009-05-01 commodity RGAGX` would drag the
 * income-statement/net-worth axis back years before the first real activity.
 * Returns `[date_first, date_last]` where `date_last` is exclusive (the +1-day
 * offset), for `intervalRanges(..., complete=true)`.
 */
export function firstAndLastDate(
  directives: DirectiveJson[],
  withPrices = true,
): [string, string] | null {
  let first: string | null = null;
  let last: string | null = null;
  directives.forEach((d) => {
    if (d.type === "transaction") {
      if (first === null || d.date < first) first = d.date;
    }
    if (d.type === "transaction" || (withPrices && d.type === "price")) {
      if (last === null || d.date > last) last = d.date;
    }
  });
  return first !== null && last !== null
    ? [first, saturate(addDays(last, 1))]
    : null;
}

/**
 * Value a cost-lot inventory under the report's `target` conversion (a currency
 * code, or `units`/`at_cost`/`at_value`), drop net-zero currencies, and
 * stringify — the display shape every chart series returns.
 */
function valueRecord(
  inventory: LotInventory,
  target: string,
  priceMap: PriceMap,
  date: string,
): Record<string, string> {
  const converted = inventory.reduceScaled(
    parseConversion(target),
    priceMap,
    date,
  );
  const out: Record<string, string> = {};
  // Plain decimals at the written scale: `toString()` sent `5e-7` and
  // dropped trailing zeros (w21/125).
  converted.forEach(({ value, scale }, currency) => {
    if (!value.isZero()) out[currency] = value.toFixed(scale);
  });
  return out;
}

// The account itself or a descendant under a `:` boundary. fava `account_balance`
// does this too; `interval_totals` uses raw `str.startswith`, and we deliberately
// break from that so `Expenses:Transport` never counts `Expenses:Transportation`
// (w21/180), matching Reports and account detail. An empty prefix is the root
// and names every account, as `startswith("")` did in fava; the boundary rule
// made it match none, so totals without an account read as all zeros (w1/191).
function matchesAccountOrChild(account: string, prefixes: string[]): boolean {
  return prefixes.some(
    (p) => p === "" || account === p || account.startsWith(`${p}:`),
  );
}

/** What a series needs to know about the ledger beyond its entries. */
interface SeriesOptions {
  /** The `fiscal-year-end` option as `MM-DD`, for the fiscal intervals. */
  fiscalYearEnd?: FiscalYearEndOption;
}

/**
 * Resolve the interval boundaries for a chart series, matching
 * `FilteredLedger.interval_ranges`: with an explicit `window` (a `time` filter's
 * `date_range`) span exactly `[begin, end)` with `complete=false` intervals;
 * without one, span the directive dates with `complete=true` intervals.
 */
function seriesRanges(
  directives: DirectiveJson[],
  key: IntervalKey,
  window: IntervalWindow | undefined,
  {
    withPrices = true,
    fiscalYearEnd,
  }: SeriesOptions & { withPrices?: boolean },
): DateRange[] {
  // Resolve first: a selection with no transaction has no span, and returning
  // `[]` before the key was read let `interval=bogus` (or a fiscal interval on
  // a calendar-year ledger) through as an empty report (w31-routine/307).
  const interval = resolveInterval(key, fiscalYearEnd);
  if (window) {
    return rangesBetween(window.begin, window.end, interval, false);
  }
  const span = firstAndLastDate(directives, withPrices);
  if (!span) return [];
  return rangesBetween(span[0], span[1], interval, true);
}

/**
 * The `[begin, end)` boundary Fava's `TimeFilter` imposes on a report. When
 * present, the interval series spans exactly this range (`dateranges(begin, end,
 * interval, complete=false)`, matching `FilteredLedger.interval_ranges` with a
 * `date_range`) rather than the transaction span. Supply the parsed range from
 * {@link "./directive-filter".parseDateRange} whenever a `time` filter is set.
 */
export interface IntervalWindow {
  begin: string;
  end: string; // exclusive
  /**
   * The `time` expression names its last day (`2026-12-01 - 2026-12-25`), not a
   * longer period (`2026-12`): {@link accountBalanceSeries} reads through it.
   */
  endsOnDay?: boolean;
}

/** The last day a window covers: fava's `FilteredLedger.end_date`. */
export function windowEndInclusive(window: IntervalWindow): string {
  return addDays(window.end, -1);
}

/**
 * Per-interval flow totals for the given account prefixes (fava
 * `ChartModule.interval_totals`): sum postings within each interval, with a
 * per-account breakdown, converted at the interval end. Covers the full period.
 *
 * `window` selects the interval boundaries: absent ⇒ the transaction span with
 * complete (rounded-out) intervals; present ⇒ exactly `[begin, end)` with
 * `complete=false` intervals (the `time`-filtered case).
 *
 * `flowRoots` names the ledger's income and expenses roots. Totals of
 * accounts under them value each posting on its own date instead of the
 * interval end, as their account trees do (w1/m49), so the rows add up to
 * the trees at every interval. Each account follows its own root, so a read
 * of every account (prefix `""`) values its expenses by day and its assets
 * at the interval end, and its `balance` is their sum.
 *
 * A row whose amount stayed unconverted on a day before its pair's first
 * price names that day in `missing_price_dates` (w31-routine/480).
 *
 * `fiscalYearEnd` (the ledger's option, `MM-DD`) defines the `fiscal_year`
 * and `fiscal_quarter` intervals; without one, those names are refused.
 */
export function intervalTotals(
  directives: DirectiveJson[],
  key: IntervalKey,
  prefixes: string[],
  target: string,
  priceMap: PriceMap,
  window?: IntervalWindow,
  {
    flowRoots = [],
    fiscalYearEnd,
  }: SeriesOptions & { flowRoots?: readonly string[] } = {},
): DateBalanceWithAccounts[] {
  // A flow total ends at the last transaction: a price dated after it adds an
  // empty month, which moved Reports' anchor onto it (w21/889). Balance series
  // keep running to the last price, which values them.
  const ranges = seriesRanges(directives, key, window, {
    withPrices: false,
    fiscalYearEnd,
  });
  const accumulators = ranges.map(() => new Map<string, FlowLots>());

  // Directives and ranges are chronological. Advance through both once instead
  // of rescanning the entire ledger for each report interval.
  let rangeIndex = 0;
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    while (
      rangeIndex < ranges.length &&
      directive.date >= ranges[rangeIndex].end
    ) {
      rangeIndex += 1;
    }
    if (rangeIndex >= ranges.length) break;
    if (directive.date < ranges[rangeIndex].begin) continue;

    const perAccount = accumulators[rangeIndex];
    directive.postings.forEach((posting) => {
      if (!posting.units || !matchesAccountOrChild(posting.account, prefixes))
        return;
      let acct = perAccount.get(posting.account);
      if (!acct) {
        // The rule follows the account, not the prefixes asked for: a read
        // of the whole ledger ("") still values its expenses by day
        // (w31-routine/479).
        acct = new FlowLots(
          target,
          priceMap,
          isFlowAccount(posting.account, flowRoots),
        );
        perAccount.set(posting.account, acct);
      }
      acct.addPosting(directive.date, posting);
    });
  }

  const conversion = parseConversion(target);
  return ranges.map((range, index) => {
    // Settled accounts, merged by the target that reads them: flows settled
    // by day read as `units`, every other account's lots as `target`.
    const groups = new Map<string, LotInventory>();
    const account_balances: Record<string, Record<string, string>> = {};
    const unvalued: UnvaluedDay[] = [];
    accumulators[index].forEach((lots, account) => {
      const { inventory, readAs, unvalued: days } = lots.settle();
      let group = groups.get(readAs);
      if (!group) {
        group = new LotInventory();
        groups.set(readAs, group);
      }
      group.merge(inventory);
      const valued = valueRecord(
        inventory,
        readAs,
        priceMap,
        range.endInclusive,
      );
      account_balances[account] = valued;
      // A flow settled by day knows its days; lots kept for `target` are
      // valued here, at the row's end.
      unvalued.push(
        ...(readAs !== target
          ? days
          : unvaluedOn(
              inventory,
              Object.keys(valued),
              conversion,
              priceMap,
              range.endInclusive,
            )),
      );
    });
    return {
      date: range.endInclusive,
      balance: valueGroups(groups, priceMap, range.endInclusive),
      account_balances,
      ...missingPriceDates(unvalued, conversion),
    };
  });
}

/**
 * A row's `missing_price_dates`: the unvalued days that came before their
 * pair's first price, each pair and day once, by date and then currency, and
 * nothing when there are none. The pair is the currency and the conversion's
 * first target, the one each amount is valued in first. Where two accounts'
 * lots of one currency are valued from different days, the later one counts:
 * until then some of it stays as it is.
 */
function missingPriceDates(
  unvalued: readonly UnvaluedDay[],
  conversion: Conversion,
): { missing_price_dates?: MissingPriceDate[] } {
  if (conversion.kind !== "currency") return {};
  const to = conversion.targets[0];
  const found = new Map<string, MissingPriceDate>();
  for (const { currency, date, first } of unvalued) {
    if (first === null) continue;
    const key = `${date}\0${currency}`;
    const known = found.get(key);
    if (known && known.first_price_date >= first) continue;
    found.set(key, { from: currency, to, date, first_price_date: first });
  }
  if (found.size === 0) return {};
  // The key is the date, then the currency, so its code points order both.
  return {
    missing_price_dates: [...found]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, entry]) => entry),
  };
}

/**
 * The sum of each group valued under the target that reads it. A lone group
 * reads as {@link valueRecord} reads it: its values pass through `units`
 * unchanged.
 */
function valueGroups(
  groups: Map<string, LotInventory>,
  priceMap: PriceMap,
  date: string,
): Record<string, string> {
  const total = new LotInventory();
  groups.forEach((inventory, readAs) =>
    inventory
      .reduceScaled(parseConversion(readAs), priceMap, date)
      .forEach(({ value, scale }, currency) =>
        total.addAmount(currency, value, scale),
      ),
  );
  return valueRecord(total, "units", priceMap, date);
}

/**
 * Cumulative end-of-interval balance for an account subtree (fava
 * `ChartModule.account_balance` / `net_worth` when given the asset+liability
 * roots). Postings accumulate across intervals.
 *
 * `window` selects the interval boundaries exactly as in {@link intervalTotals}:
 * a `time` filter's `[begin, end)` (complete=false) vs. the transaction span.
 * The running inventory still accumulates from the earliest directive, so the
 * synthetic opening-balance entries (dated `begin - 1`, produced by the clamp)
 * are folded into the balance before the first in-window interval end.
 *
 * Every transaction counts, `U`-flagged ones included: Fava leaves them out of
 * its balance series so the `unrealized` plugin is not counted twice under
 * market valuation, but the Accounts tab's tree counts them, and Home's
 * Liabilities read $0.00 over an Accounts root of -250 (w21/888; the CLI's
 * series stopped filtering them in w5/083).
 *
 * The interval that holds `today` (the server's local date by default)
 * counts only entries dated through today, valued at today. The one exception
 * is a window that ends on a day the caller named: its last point reads
 * through that day, as the account trees beside it do. The caller's date need
 * not be the server's, which is UTC: in a morning east of it, a client's
 * `2026-12-01 - 2026-12-25` lost everything dated that day (w23-routine/480).
 *
 * A point that holds something its own day has no price for keeps it in its
 * own commodity, and names the day in `missing_price_dates` when a later price
 * would value it: fund shares bought in January and first quoted in April read
 * as an April gain, with nothing that dated the quote (w31-routine/788).
 *
 * `fiscalYearEnd` (the ledger's option, `MM-DD`) defines the `fiscal_year`
 * and `fiscal_quarter` intervals, as in {@link intervalTotals}.
 */
export function accountBalanceSeries(
  directives: DirectiveJson[],
  key: IntervalKey,
  prefixes: string[],
  target: string,
  priceMap: PriceMap,
  window?: IntervalWindow,
  {
    today = localTodayStr(),
    fiscalYearEnd,
  }: SeriesOptions & { today?: string } = {},
): DateBalance[] {
  const ranges = seriesRanges(directives, key, window, { fiscalYearEnd });
  if (ranges.length === 0) return [];
  const txns = directives
    .filter(
      (d): d is Extract<DirectiveJson, { type: "transaction" }> =>
        d.type === "transaction",
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  const inventory = new LotInventory();
  let idx = 0;
  const advanceTo = (before: string) => {
    while (idx < txns.length && txns[idx].date < before) {
      txns[idx].postings.forEach((posting) => {
        if (posting.units && matchesAccountOrChild(posting.account, prefixes)) {
          inventory.addPosting(posting);
        }
      });
      idx += 1;
    }
  };
  const conversion = parseConversion(target);
  const pointAt = (date: string, valuedOn: string): DateBalance => {
    const balance = valueRecord(inventory, target, priceMap, valuedOn);
    return {
      date,
      balance,
      ...missingPriceDates(
        unvaluedOn(
          inventory,
          Object.keys(balance),
          conversion,
          priceMap,
          valuedOn,
        ),
        conversion,
      ),
    };
  };
  const tomorrow = addDays(today, 1);
  const namedEnd = window?.endsOnDay ? window.end : undefined;
  return ranges.map((range) => {
    // The interval holding today reads through today, not its end: an entry
    // dated later this month lands in the next day's balance, not this
    // point's, so every client's "now" agrees (w21/1014).
    if (
      range.begin <= today &&
      tomorrow < range.end &&
      range.end !== namedEnd
    ) {
      advanceTo(tomorrow);
      const point = pointAt(range.endInclusive, today);
      advanceTo(range.end);
      return point;
    }
    advanceTo(range.end);
    return pointAt(range.endInclusive, range.endInclusive);
  });
}

/**
 * The day a report's current balance counts through, or `null` without an
 * interval. The point of {@link accountBalanceSeries} that holds this day is
 * the report's "now", and the points after it hold entries dated ahead: rent
 * written for February and March read as January's net worth
 * (w31-routine/813).
 *
 * That is `today`, except where the series says otherwise: a series that ends
 * before today counts through its end, and so does one that begins after
 * today, or whose window ends on a day the caller named, which is then the
 * day they ask about.
 */
export function balanceAsOf(
  directives: DirectiveJson[],
  key: IntervalKey,
  window: IntervalWindow | undefined,
  { today, fiscalYearEnd }: SeriesOptions & { today: string },
): string | null {
  const ranges = seriesRanges(directives, key, window, { fiscalYearEnd });
  if (ranges.length === 0) return null;
  const end = ranges[ranges.length - 1].endInclusive;
  const ahead = end > today && ranges[0].begin <= today && !window?.endsOnDay;
  return ahead ? today : end;
}

/**
 * Running-balance line chart for an account subtree (fava
 * `ChartModule.linechart`): a point at each date the balance changed, valued at
 * that date. Currencies that drop to zero are re-emitted as `"0"` for one point
 * so the chart shows the decline (fava's `last_currencies` behavior).
 */
export function linechartSeries(
  directives: DirectiveJson[],
  prefixes: string[],
  target: string,
  priceMap: PriceMap,
): DateBalance[] {
  const running = new LotInventory();
  let lastDate: string | null = null;
  const points: Array<{ date: string; balance: LotInventory }> = [];

  directives.forEach((directive) => {
    if (directive.type !== "transaction") return;
    directive.postings.forEach((posting) => {
      if (!posting.units || !matchesAccountOrChild(posting.account, prefixes))
        return;
      if (lastDate !== null && directive.date > lastDate) {
        points.push({ date: lastDate, balance: running.clone() });
      }
      running.addPosting(posting);
      lastDate = directive.date;
    });
  });
  if (lastDate !== null)
    points.push({ date: lastDate, balance: running.clone() });

  let lastCurrencies: Set<string> | null = null;
  return points.map((point) => {
    const balance = valueRecord(point.balance, target, priceMap, point.date);
    const currencies = new Set(Object.keys(balance));
    if (lastCurrencies) {
      lastCurrencies.forEach((currency) => {
        if (!currencies.has(currency)) balance[currency] = "0";
      });
    }
    lastCurrencies = currencies;
    return { date: point.date, balance };
  });
}
