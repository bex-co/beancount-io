import {
  addDays,
  addMonths,
  addQuarters,
  addWeeks,
  addYears,
  differenceInCalendarDays,
  format,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
} from "date-fns";
import {
  absDecimalNumber,
  type DecimalFraction,
  isPositiveDecimalNumber,
  negateDecimalNumber,
  parseDecimalNumber,
  sumDecimalFractions,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import { ledgerDateFormat } from "@/common/lib/format/ledger-date";
import { formatDateAxis } from "@/common/lib/chart/chart";
import {
  availableChartIntervals,
  END_OF_YEAR,
  fiscalPeriodStart,
  isFiscalInterval,
  type FiscalYearEnd,
} from "@/common/lib/fava-options/fiscal-year";
import {
  asciiDigits,
  toISODate,
  utcDate,
} from "@/common/lib/fava-options/time-filter";
import { CHART_INTERVALS, type ChartInterval } from "@/common/types/chart";
import { BudgetInterval } from "@/graphql/definitions";
import type {
  BudgetEntry,
  BudgetGroup,
  BudgetHistoryEntry,
  BudgetValue,
} from "./types";

interface ParsedBudgetAmount {
  /**
   * The ledger's decimal. Budget text and arithmetic use it: a double reads
   * 9007199254740993 as …992 and loses the one-unit variance (w4/m55).
   */
  exact: string;
  currency: string;
}

interface BudgetFields {
  account: string;
  interval: string;
  currency: string;
  amount: string;
}

export function parseBudgetAmount(amount: string): ParsedBudgetAmount {
  const [number = "0", currency = ""] = amount.trim().split(/\s+/);
  const exact = parseDecimalNumber(number) ?? "0";
  return { exact, currency };
}

/** A dated target is shown as a magnitude, including for income budgets. */
export function budgetTargetAmount(amount: string) {
  const [number, currency] = amount.trim().split(/\s+/);
  return number && currency
    ? { number: absDecimalNumber(number), currency }
    : null;
}

export function formatBudgetTargetAmount(
  amount: string,
  formatLedgerNumber: (value: string) => string,
): string {
  const target = budgetTargetAmount(amount);
  return target
    ? `${formatLedgerNumber(target.number)} ${target.currency}`
    : amount;
}

/**
 * The direction of a budget: `-1` for an income target, `1` for an expense
 * cap. A budget on the ledger's income root (`name_income`) is an income
 * target whatever its sign. Add Budget stores one negative, but a line written
 * by hand or by `bea` before w1/454 is positive; read by its sign, a 4,000
 * month showed a green "Below target" beside a 5,000 target (w1/455).
 *
 * Any other budget takes its direction from its history rather than from the
 * amount in effect today, a negative amount marking an income target. Zeroing
 * an income target (Delete rewrites history, so "0" is the natural way to stop
 * tracking one) stores a sign-less "0", and the chart then ran on expense
 * rules: income drawn as negative bars and a missed month on the favourable
 * side (w21/475, as mobile's `groupDirection`). The newest entry that has a
 * sign decides; a budget that was only ever zero is an expense cap.
 */
export function budgetGroupDirection(
  group: Pick<BudgetGroup, "account" | "amount" | "budgetHistory">,
  incomeRoot: string,
): 1 | -1 {
  if (isUnderAccountRoot(group.account, incomeRoot)) return -1;
  for (let i = group.budgetHistory.length - 1; i >= 0; i -= 1) {
    const { exact } = parseBudgetAmount(group.budgetHistory[i]!.amount);
    if (exact.startsWith("-")) return -1;
    if (isPositiveDecimalNumber(exact)) return 1;
  }
  return parseBudgetAmount(group.amount).exact.startsWith("-") ? -1 : 1;
}

/** Whether `account` is `root` or beneath it; `IncomeTax` is not `Income`. */
export function isUnderAccountRoot(account: string, root: string): boolean {
  return Boolean(root) && (account === root || account.startsWith(`${root}:`));
}

/** An account the ledger opens, with its close, as `getLedgerAccountDirectives` lists it. */
export interface BudgetAccountSpan {
  account: string;
  closedAt?: string | null;
}

/**
 * The last day a budget on `account` counts: the latest close among the
 * accounts the ledger opens at or under it, once every one of them is closed;
 * null while any is open (w1/470). Beancount takes a posting dated on a close
 * and refuses every one after it, so the budget has nothing left to meet.
 * This is `bea report budget`'s `budget_end` (w1/469): a parent the ledger
 * never opens itself ends with the last of its children, and an account the
 * ledger never opens has no end here.
 */
export function budgetEnd(
  account: string,
  accounts: readonly BudgetAccountSpan[],
): string | null {
  let end: string | null = null;
  for (const { account: opened, closedAt } of accounts) {
    if (!isUnderAccountRoot(opened, account)) continue;
    if (!closedAt) return null;
    if (end === null || closedAt > end) end = closedAt;
  }
  return end;
}

/**
 * The amount a new budget stores, from what was typed and its account. The
 * card reads a negative budget as an income target and a positive one as a
 * spending cap, so "3500" typed for Income:Salary was stored as a cap and a
 * 4,000 salary read "Below target" (w2/117, as mobile's w4/039 and w21/302).
 * A target on the ledger's income root (`name_income`, not the literal
 * "Income") is stored negative and anything else positive, whatever sign was
 * typed; a zero stays unsigned.
 */
export function budgetAmountForAccount(
  number: string,
  account: string,
  incomeRoot: string,
): string {
  const magnitude = number.trim().replace(/^[+-]/, "");
  if (!isPositiveDecimalNumber(magnitude)) return magnitude;
  return isUnderAccountRoot(account, incomeRoot) ? `-${magnitude}` : magnitude;
}

/**
 * A budget's history as the card reads it. On the ledger's income root every
 * amount is the target Add Budget would store, negative whatever sign the line
 * was written with (`budgetAmountForAccount`), so a positive line and a later
 * negative one prorate as one target instead of cancelling out (w1/455). Any
 * other budget is read as written.
 */
export function budgetHistoryAsRead(
  group: Pick<BudgetGroup, "account" | "budgetHistory">,
  incomeRoot: string,
): BudgetHistoryEntry[] {
  if (!isUnderAccountRoot(group.account, incomeRoot)) {
    return group.budgetHistory;
  }
  return group.budgetHistory.map((entry) => {
    const [number = "", ...currency] = entry.amount.trim().split(/\s+/);
    return {
      ...entry,
      amount: [
        budgetAmountForAccount(number, group.account, incomeRoot),
        ...currency,
      ].join(" "),
    };
  });
}

function getBudgetFields(entry: BudgetEntry): BudgetFields | null {
  const account = typeof entry.values[0] === "string" ? entry.values[0] : "";
  const interval = typeof entry.values[1] === "string" ? entry.values[1] : "";
  const amountRaw = entry.values[2];

  if (
    !account ||
    !interval ||
    !amountRaw ||
    typeof amountRaw !== "object" ||
    !("number" in amountRaw)
  ) {
    return null;
  }

  const number = parseDecimalNumber(String((amountRaw as BudgetValue).number));
  const currency = String((amountRaw as BudgetValue).currency ?? "");
  if (number === null || !currency) return null;

  return {
    account,
    interval,
    currency,
    amount: `${(amountRaw as BudgetValue).number} ${currency}`,
  };
}

/**
 * Fava keeps one budget history per account and currency. A newer directive
 * replaces the previous directive for that pair, even when its cadence changes.
 *
 * `entries` arrive as the journal returns them, newest first. Reversing them
 * before the stable date sort keeps two directives on the same date in
 * ledger order, so the later one is the current target (w4/232).
 */
export function groupBudgetEntries(
  entries: BudgetEntry[],
  activeDate = format(new Date(), "yyyy-MM-dd"),
): BudgetGroup[] {
  const groups = new Map<
    string,
    Array<{ entry: BudgetEntry; fields: BudgetFields }>
  >();

  for (const entry of [...entries].reverse()) {
    const fields = getBudgetFields(entry);
    if (!fields) continue;
    const key = `${fields.account}::${fields.currency}`;
    const group = groups.get(key) ?? [];
    group.push({ entry, fields });
    groups.set(key, group);
  }

  return Array.from(groups.values())
    .map((groupEntries) => {
      const sorted = [...groupEntries].sort((a, b) =>
        a.entry.date.localeCompare(b.entry.date),
      );
      const current =
        [...sorted].reverse().find(({ entry }) => entry.date <= activeDate) ??
        sorted[0];

      return {
        account: current.fields.account,
        interval: current.fields.interval,
        currency: current.fields.currency,
        amount: current.fields.amount,
        entry_hash: current.entry.entry_hash,
        budgetHistory: sorted.map(({ entry, fields }) => ({
          date: entry.date,
          interval: fields.interval,
          amount: fields.amount,
          entry_hash: entry.entry_hash,
        })),
      };
    })
    .sort(
      (a, b) =>
        a.account.localeCompare(b.account) ||
        a.currency.localeCompare(b.currency),
    );
}

const CALENDAR_ALIASES = new Map<string, ChartInterval>([
  ["day", "daily"],
  ["week", "weekly"],
  ["month", "monthly"],
  ["quarter", "quarterly"],
  ["year", "yearly"],
]);

export const BUDGET_INTERVAL_LABEL_KEYS = {
  daily: "page.budget.budgetIntervalDaily",
  weekly: "page.budget.budgetIntervalWeekly",
  monthly: "page.budget.budgetIntervalMonthly",
  quarterly: "page.budget.budgetIntervalQuarterly",
  yearly: "page.budget.budgetIntervalYearly",
  fiscal_year: "component.intervalSelect.fiscalYear",
  fiscal_quarter: "component.intervalSelect.fiscalQuarter",
} as const satisfies Record<ChartInterval, string>;

export const BUDGET_INTERVAL_VALUES = {
  daily: BudgetInterval.Daily,
  weekly: BudgetInterval.Weekly,
  monthly: BudgetInterval.Monthly,
  quarterly: BudgetInterval.Quarterly,
  fiscal_quarter: BudgetInterval.FiscalQuarter,
  yearly: BudgetInterval.Yearly,
  fiscal_year: BudgetInterval.FiscalYear,
} as const satisfies Record<ChartInterval, BudgetInterval>;

function normalizeInterval(interval: string): ChartInterval | undefined {
  const name = interval.toLowerCase();
  return (
    CALENDAR_ALIASES.get(name) ??
    CHART_INTERVALS.find((value) => value === name)
  );
}

/** The budget's read interval, if Fava accepts it for this ledger. */
export function budgetChartInterval(
  interval: string,
  fiscalYearEnd: FiscalYearEnd,
): ChartInterval | undefined {
  const cadence = normalizeInterval(interval);
  if (
    isFiscalInterval(cadence) &&
    !availableChartIntervals(fiscalYearEnd).includes(cadence)
  )
    return undefined;
  return cadence;
}

/** The five calendar cadences used by the Interval filter. */
export function calendarBudgetInterval(interval: string) {
  const cadence = normalizeInterval(interval);
  return cadence && !isFiscalInterval(cadence)
    ? BUDGET_INTERVAL_VALUES[cadence]
    : undefined;
}

function getIntervalStart(
  date: Date,
  interval: ChartInterval | undefined,
  fiscalYearEnd: FiscalYearEnd,
): Date {
  switch (interval) {
    case "daily":
      return startOfDay(date);
    case "weekly":
      return startOfWeek(date, { weekStartsOn: 1 });
    case "quarterly":
      return startOfQuarter(date);
    case "yearly":
      return startOfYear(date);
    case "fiscal_year":
    case "fiscal_quarter": {
      const start = startOfDay(date);
      const { year, month, day } = fiscalPeriodStart(
        {
          year: date.getFullYear(),
          month: date.getMonth() + 1,
          day: date.getDate(),
        },
        interval,
        fiscalYearEnd,
      );
      start.setFullYear(year, month - 1, day);
      return start;
    }
    default:
      return startOfMonth(date);
  }
}

function getNextIntervalStart(
  date: Date,
  interval: ChartInterval | undefined,
  fiscalYearEnd: FiscalYearEnd,
): Date {
  const start = getIntervalStart(date, interval, fiscalYearEnd);
  switch (interval) {
    case "daily":
      return addDays(start, 1);
    case "weekly":
      return addWeeks(start, 1);
    case "quarterly":
    case "fiscal_quarter":
      return addQuarters(start, 1);
    case "yearly":
    case "fiscal_year":
      return addYears(start, 1);
    default:
      return addMonths(start, 1);
  }
}

/**
 * The first day the period ending on `end` covers: its calendar start, or
 * `windowStart` when the time span begins inside it. The server starts a
 * span's series on its first day, so "Last 12 months" from 27 November or
 * "This year" from a Thursday has a first period of a few days (w5/1251).
 */
export function budgetPeriodStart(
  end: string,
  interval: string,
  windowStart: string | null = null,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): string {
  const start = format(
    getIntervalStart(parseISO(end), normalizeInterval(interval), fiscalYearEnd),
    "yyyy-MM-dd",
  );
  return windowStart !== null && windowStart > start ? windowStart : start;
}

function getDaysInBudgetPeriod(
  date: Date,
  interval: ChartInterval,
  fiscalYearEnd: FiscalYearEnd,
): number {
  return differenceInCalendarDays(
    getNextIntervalStart(date, interval, fiscalYearEnd),
    getIntervalStart(date, interval, fiscalYearEnd),
  );
}

/**
 * Convert the active directives to the chart's interval. This mirrors Fava's
 * daily-equivalent calculation and correctly handles changes mid-period.
 *
 * Each day adds its directive's amount over the days in that directive's
 * period. The sum is taken exactly and rounded once to `digits` — the
 * budget's display precision — so an exactly met target compares as met and
 * a share that does not terminate (100 a month over a 7-day week) is rounded
 * the way the card writes it (w4/m55).
 *
 * The first calendar target counts from the start of the period it falls in, not from
 * its own day: a budget set on the 27th is a budget for that month, whose
 * actual holds the spending from before the 27th (w5/1252, as mobile's
 * w21/301). Every directive dated that day back-fills, so the last of them, a
 * same-day correction, is the target (w21/622), and its own period bounds the
 * back-fill, so a monthly target changed to yearly the next day does not claim
 * the whole year (w21/762). Fiscal targets and later directives take effect
 * on their own dates.
 *
 * `through` is the budget's last day (`budgetEnd`): the period holding it
 * counts its share up to that day, and a later period counts nothing (w1/470).
 * `windowStart` is the time span's first day: a period the span begins inside
 * counts its share from that day, as one it ends inside does (w5/1251), and
 * the first target back-fills no further.
 */
export function calculateBudgetForInterval(
  intervalEnd: string,
  chartInterval: string,
  history: BudgetHistoryEntry[],
  digits: number,
  through: string | null = null,
  windowStart: string | null = null,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): string {
  const start = budgetPeriodStart(
    intervalEnd,
    chartInterval,
    windowStart,
    fiscalYearEnd,
  );
  const end = through !== null && through < intervalEnd ? through : intervalEnd;
  const ordered = [...history]
    .sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((entry) => {
      const interval = budgetChartInterval(entry.interval, fiscalYearEnd);
      return interval
        ? [{ ...entry, interval, ...parseBudgetAmount(entry.amount) }]
        : [];
    });

  // Only the period holding the first target's day back-fills, to the start of
  // that target's own period holding it but no earlier than this one's: a
  // period that ends before it has no target (w5/1193), and one after it has
  // it already.
  const firstDate = ordered[0]?.date ?? "";
  const governing = ordered.filter((entry) => entry.date === firstDate).at(-1);
  const backfillFrom =
    governing &&
    !isFiscalInterval(governing.interval) &&
    firstDate > start &&
    firstDate <= end
      ? budgetPeriodStart(firstDate, governing.interval, start, fiscalYearEnd)
      : firstDate;
  const effectiveFrom = (entry: { date: string }) =>
    entry.date === firstDate ? backfillFrom : entry.date;

  // Consecutive days under one directive and period length are one term.
  const terms: DecimalFraction[] = [];
  let activeIndex = -1;
  const lastDay = parseISO(end);
  for (let day = parseISO(start); day <= lastDay; day = addDays(day, 1)) {
    const date = format(day, "yyyy-MM-dd");
    while (
      activeIndex + 1 < ordered.length &&
      effectiveFrom(ordered[activeIndex + 1]) <= date
    ) {
      activeIndex += 1;
    }

    const active = ordered[activeIndex];
    if (!active) continue;
    const periodDays = getDaysInBudgetPeriod(
      day,
      active.interval,
      fiscalYearEnd,
    );
    const last = terms.at(-1);
    if (last?.value === active.exact && last.denominator === periodDays) {
      last.numerator += 1;
    } else {
      terms.push({
        value: active.exact,
        numerator: 1,
        denominator: periodDays,
      });
    }
  }

  return sumDecimalFractions(terms, digits);
}

/**
 * The first and last day an explicit day range (`2025-01-01 - 2025-12-31`)
 * names, however its days are spelled: the server's lexer closes the spaces
 * at a dash up, reads one-to-three-digit fields and any script's decimal
 * digits, so the span is read the same way here and normalized to ISO.
 */
function explicitDayRange(
  time: string | undefined,
): { start: string; end: string } | null {
  if (time === undefined) return null;
  const match =
    /^(\d{4})-(\d{1,3})-(\d{1,3})-(\d{4})-(\d{1,3})-(\d{1,3})$/.exec(
      asciiDigits(time.trim()).replace(/\s*-\s*/g, "-"),
    );
  if (!match) return null;
  const days = match.slice(1).map(Number);
  const start = utcDate(days[0], days[1], days[2]);
  const end = utcDate(days[3], days[4], days[5]);
  return start && end ? { start: toISODate(start), end: toISODate(end) } : null;
}

/**
 * Whether a Budget time filter names a span that is over: an explicit range
 * (`2025-01-01 - 2025-12-31`) whose last day is before `today`, as "Last
 * year" is. This year and a rolling year still run; All time never ends.
 */
export function budgetSpanEnded(
  time: string | undefined,
  today: string,
): boolean {
  const end = explicitDayRange(time)?.end;
  return end !== undefined && end < today;
}

/** A live period includes its last day; a quiet summary day is already complete. */
export function budgetPeriodInProgress(
  end: string,
  asOf: string,
  today: string,
  endsOn: string | null,
): boolean {
  const calendarPeriodOpen = asOf === today ? end >= today : end > asOf;
  return calendarPeriodOpen && (endsOn === null || endsOn > asOf);
}

/**
 * The first day of a Budget time filter that is an explicit range: This year
 * and Last year from 1 January, Last 12 months from the same day a year back.
 * All time has none.
 */
export function budgetSpanStart(time: string | undefined): string | null {
  return explicitDayRange(time)?.start ?? null;
}

/**
 * The period a Budget card's headline describes, as its inclusive end date and
 * the index of the interval-totals bucket that covers it (`null` when no
 * bucket does, i.e. nothing was posted in it).
 *
 * A span still running ("This year", "All time", a rolling year) headlines
 * the whole interval containing `today`: never a bucket that starts later,
 * and never the window's end, which clips the period at today and so
 * prorates its target. (A period the window begins inside holds only the
 * days from its start, and the caller budgets those alone, w5/1251.)
 * A span that has ended ("Last year") headlines its final bucket.
 */
export function budgetHeadlinePeriod(
  bucketEnds: string[],
  interval: string,
  today: string,
  spanEnded: boolean,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): { end: string; bucket: number | null } | null {
  if (spanEnded) {
    if (bucketEnds.length === 0) return null;
    return {
      end: bucketEnds[bucketEnds.length - 1],
      bucket: bucketEnds.length - 1,
    };
  }
  const day = parseISO(today);
  const end = format(
    addDays(
      getNextIntervalStart(day, normalizeInterval(interval), fiscalYearEnd),
      -1,
    ),
    "yyyy-MM-dd",
  );
  const bucket = bucketEnds.findIndex(
    (bucketEnd) =>
      bucketEnd >= today &&
      budgetPeriodStart(bucketEnd, interval, null, fiscalYearEnd) <= today,
  );
  return { end, bucket: bucket === -1 ? null : bucket };
}

/** Actual minus target, exactly. */
export function budgetVariance(actual: string, budget: string): string {
  return sumDecimalNumbers([actual, negateDecimalNumber(budget)]);
}

/**
 * Read a currency amount from a sparse interval inventory.
 * Ledger serialization omits zero currencies, so a missing key on a returned
 * interval means 0 — distinct from an empty series (handled by the caller).
 * Malformed values stay null so the UI does not invent a number.
 */
export function readSparseBalanceAmount(
  balance: Record<string, unknown>,
  currency: string,
  direction = 1,
): string | null {
  const value = balance[currency];
  if (value === null || value === undefined) return "0";
  const exact = parseDecimalNumber(String(value));
  if (exact === null) return null;
  return direction < 0 ? negateDecimalNumber(exact) : exact;
}

/**
 * A budget period by name, in the reader's language: "September 2025" for a
 * month, "Q3 2025" for a quarter, "2025" for a year, and its first day for a
 * week or a day. `start` is the period's first day, `yyyy-MM-dd`.
 *
 * A period the time span cuts off (`start` later than its calendar start, as
 * `budgetPeriodStart` gives it) is named by the days it covers through `end`,
 * "2025-12-07 – 2025-12-31", as the span's own dates are: its figures are not
 * the whole year's (w5/1251).
 */
export function budgetPeriodName(
  start: string,
  interval: string,
  language: string,
  quarterOf: (quarter: number, year: number) => string,
  weekOf: (day: string) => string,
  end?: string,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): string {
  const cadence = normalizeInterval(interval);
  if (isFiscalInterval(cadence)) {
    return formatDateAxis(end ?? start, cadence, fiscalYearEnd);
  }
  if (
    end !== undefined &&
    budgetPeriodStart(end, interval, null, fiscalYearEnd) !== start
  ) {
    return `${start} – ${end}`;
  }
  const [year, month] = start.split("-").map(Number);
  switch (cadence) {
    case "monthly": {
      // Not Date.UTC, which reads years 0–99 as 1900–1999: a budget opening
      // in year 50 named "March 1950" (w4/283, w4/1032).
      const first = new Date(0);
      first.setUTCFullYear(year, month - 1, 1);
      return ledgerDateFormat(language, {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(first);
    }
    case "quarterly":
      return quarterOf(Math.floor((month - 1) / 3) + 1, year);
    case "yearly":
      return String(year);
    case "weekly":
      return weekOf(start);
    default:
      return start;
  }
}
