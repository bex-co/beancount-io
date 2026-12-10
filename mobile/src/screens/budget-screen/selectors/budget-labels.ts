/**
 * Interval and time-span vocabulary for the budget screens. Pure string
 * mapping, kept out of the components so the fava `time` filter values are
 * unit-testable.
 */
import { utcDate } from "../../../common/calendar-date";
import {
  formatLedgerMonthDay,
  localizeDigits,
} from "../../../common/date-format";
import { getFormatDate } from "../../../common/format-util";
import {
  formatSignedMoneyWithCurrency,
  roundMoney,
} from "../../../common/number-utils";
import { formatTimeFilter } from "../../transactions-screen/filters/select-filter-query";
import {
  formatFiscalPeriod,
  isFiscalInterval,
  writableFiscalIntervals,
  type FiscalYearEnd,
} from "../../../common/fiscal-year";
import {
  addDaysISO,
  budgetCadence,
  nextIntervalStartISO,
  type BudgetCadence,
  type BudgetStatus,
} from "./budget-selectors";

/**
 * "2 entries" for a budget card's history toggle, in the language's digits: `t`
 * prints the count in Latin digits, so Persian read "2 مورد" under amounts and
 * axis ticks in Persian digits (w22/043).
 */
export function historyCountLabel(
  count: number,
  t: (key: string, params?: Record<string, unknown>) => string,
  locale: string,
): string {
  return localizeDigits(t("budgetHistoryCount", { count }), locale);
}

/**
 * Translation key for a directive's cadence, e.g. "monthly" or "month" →
 * budgetIntervalMonthly. Keyed by the raw text, `year` and `fiscal_year` read
 * as Monthly (w23-routine/314).
 */
const INTERVAL_LABEL_KEYS: Record<BudgetCadence, string> = {
  daily: "budgetIntervalDaily",
  weekly: "budgetIntervalWeekly",
  monthly: "budgetIntervalMonthly",
  quarterly: "budgetIntervalQuarterly",
  yearly: "budgetIntervalYearly",
  fiscal_year: "budgetIntervalFiscalYear",
  fiscal_quarter: "budgetIntervalFiscalQuarter",
};

export function intervalLabelKey(interval: string): string {
  const cadence = budgetCadence(interval);
  // Unknown cadences label as monthly, matching the proration fallback.
  return cadence ? INTERVAL_LABEL_KEYS[cadence] : "budgetIntervalMonthly";
}

/**
 * Axis label for one charted period. Monthly and quarterly periods reuse the
 * app's existing month-abbreviation keys ("01".."12"); longer and shorter
 * cadences label themselves.
 *
 * A bar is labelled by the period's own last day, not the date the server
 * sent: on a windowed span the last range ends today, so the current quarter
 * read as the current month ("OCT") where the full history said "DEC", and
 * this week as 10/21 beside 10/25 (w21/219).
 */
export function periodAxisLabel(
  date: string,
  interval: string,
  t: (key: string) => string,
  locale = "en",
  /**
   * The last day of a window that ended before today, which ends its last
   * period early: last year's last week runs to January 4 and was labelled
   * "1/4", a date of the next year (w21/764).
   */
  windowEnd?: string,
  fiscalYearEnd?: FiscalYearEnd,
): string {
  const cadence = budgetCadence(interval);
  if (cadence === "yearly") {
    return localizeDigits(date.slice(0, 4), locale);
  }
  if (cadence === "daily") {
    return formatLedgerMonthDay(date, locale);
  }
  // Fava's own name for a fiscal period, as the dashboard labels it: the bars
  // of a July–June year read "JUN" and "DEC" (w23-routine/314).
  if (isFiscalInterval(cadence) && fiscalYearEnd) {
    const [year, month, day] = date.slice(0, 10).split("-").map(Number);
    return localizeDigits(
      formatFiscalPeriod({ year, month, day }, cadence, fiscalYearEnd),
      locale,
    );
  }
  const periodEnd = addDaysISO(
    nextIntervalStartISO(date, interval, fiscalYearEnd),
    -1,
  );
  const end =
    windowEnd !== undefined && windowEnd < periodEnd ? windowEnd : periodEnd;
  if (cadence === "weekly") {
    return formatLedgerMonthDay(end, locale);
  }
  return t(end.slice(5, 7));
}

/**
 * Translation key for a cadence used as an adjective in a sentence ("the
 * monthly budget"). The picker's label is an adverb in several languages, so
 * lowercased into the delete alert it read "Das monatlich Budget" and
 * "ежемесячно бюджет" (w21/097).
 */
const INTERVAL_ADJECTIVE_KEYS: Record<BudgetCadence, string> = {
  daily: "budgetIntervalAdjDaily",
  weekly: "budgetIntervalAdjWeekly",
  monthly: "budgetIntervalAdjMonthly",
  quarterly: "budgetIntervalAdjQuarterly",
  yearly: "budgetIntervalAdjYearly",
  fiscal_year: "budgetIntervalAdjFiscalYear",
  fiscal_quarter: "budgetIntervalAdjFiscalQuarter",
};

export function intervalAdjectiveKey(interval: string): string {
  const cadence = budgetCadence(interval);
  return cadence
    ? INTERVAL_ADJECTIVE_KEYS[cadence]
    : "budgetIntervalAdjMonthly";
}

type CalendarBudgetInterval =
  "DAILY" | "WEEKLY" | "MONTHLY" | "QUARTERLY" | "YEARLY";

/** A cadence as the schema's `BudgetInterval` names it, e.g. "FISCAL_YEAR". */
export type WritableBudgetInterval =
  CalendarBudgetInterval | "FISCAL_QUARTER" | "FISCAL_YEAR";

/**
 * The cadences Add and Update offer, in chronological order with each fiscal
 * one after its calendar twin, as the dashboard lists them (`7626f0053`). A
 * fiscal one only when the ledger's `fiscal-year-end` permits it, by the
 * server's rule, so the form never offers one the API refuses. A calendar-year
 * ledger, a year end not read (yet), and a server older than fiscal writes get
 * the five calendar cadences (w23-routine/335).
 */
export function budgetIntervalOptions(
  fiscalYearEnd: FiscalYearEnd | null | undefined,
): WritableBudgetInterval[] {
  const fiscal = writableFiscalIntervals(fiscalYearEnd);
  return [
    "DAILY",
    "WEEKLY",
    "MONTHLY",
    "QUARTERLY",
    ...(fiscal.includes("fiscal_quarter") ? ["FISCAL_QUARTER" as const] : []),
    "YEARLY",
    ...(fiscal.includes("fiscal_year") ? ["FISCAL_YEAR" as const] : []),
  ];
}

/**
 * The schema's `BudgetInterval` an Update writes a directive's cadence as:
 * `year` → YEARLY, `fiscal_year` → FISCAL_YEAR. Changing only the amount of a
 * fiscal budget used to force a calendar cadence in its place (w23-routine/314,
 * w23-routine/335). One Fava does not know labels and prorates as Monthly, so
 * it is written as that.
 */
export function writableBudgetInterval(
  interval: string,
): WritableBudgetInterval {
  return (budgetCadence(interval)?.toUpperCase() ??
    "MONTHLY") as WritableBudgetInterval;
}

/**
 * The calendar cadence nearest a fiscal one, where the Interval picker opens
 * when the card's own cadence is not offered: a fiscal year's twin is a year,
 * not the first option, Daily.
 */
export function nearestWritableInterval(
  interval: string,
): CalendarBudgetInterval {
  const cadence = budgetCadence(interval);
  if (cadence === "fiscal_year") return "YEARLY";
  if (cadence === "fiscal_quarter") return "QUARTERLY";
  return writableBudgetInterval(interval) as CalendarBudgetInterval;
}

/** Exhaustive, so a new variance status is a compile error rather than "On target". */
export const STATUS_LABEL_KEYS: Record<BudgetStatus, string> = {
  above: "budgetAboveTarget",
  below: "budgetBelowTarget",
  on: "budgetOnTarget",
  progress: "budgetInProgress",
};

/**
 * Budget's window keys. A narrower set than the app's `TimeRange` because the
 * windows are calendar-anchored (fava evaluates them server-side) rather than
 * rolling — but they wear the same pill labels as every other chart, so the
 * control reads identically across the app. Same pattern as the transactions
 * filter's `DateRangeKey`.
 */
export type BudgetTimeSpan = "this-year" | "last-year" | "last-12m" | "all";

export const BUDGET_TIME_SPANS: BudgetTimeSpan[] = [
  "this-year",
  "last-year",
  "last-12m",
  "all",
];

/**
 * The span both the page and the Home panel open on. They must agree: the
 * panel reads the latest period out of the same query the page renders, so a
 * shared default means one cached result serves both instead of two.
 */
export const DEFAULT_BUDGET_SPAN: BudgetTimeSpan = "this-year";

export const TIME_SPAN_LABEL_KEYS: Record<BudgetTimeSpan, string> = {
  "this-year": "rangeYTD",
  "last-year": "rangeLastYear",
  "last-12m": "range1Y",
  all: "rangeAll",
};

/**
 * The window Home's budget panel prices actuals over: January through the end
 * of the current month. It holds for the whole month, where year-to-date
 * ended on today and so changed every day, leaving the next day offline with
 * no cached actuals to read (w21/184).
 */
export function budgetPanelWindow(today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const lastDay = utcDate(year, month, 0).getUTCDate();
  return formatTimeFilter({
    start: `${today.slice(0, 4)}-01-01`,
    end: `${today.slice(0, 7)}-${String(lastDay).padStart(2, "0")}`,
  });
}

/**
 * Map a pill to fava's `time` filter syntax. `undefined` means no filter (all
 * time). Every other span is an explicit inclusive range built from the
 * device's date, never a relative variable the server resolves on its own
 * calendar. Year to date and the rolling window end today: fava's `year`
 * is the whole calendar year, which charted unstarted months and made the
 * card report a budget for a month that had not begun.
 */
export function timeSpanToFilter(
  span: BudgetTimeSpan,
  today: string = getFormatDate(new Date()),
): string | undefined {
  switch (span) {
    case "this-year":
      return formatTimeFilter({
        start: `${today.slice(0, 4)}-01-01`,
        end: today,
      });
    case "last-year": {
      // From the device's date, as "This year" is: fava's `year-1` resolves
      // on the server's calendar, so around New Year the two chips charted
      // different "years" for hours (w21/148).
      const year = String(Number(today.slice(0, 4)) - 1).padStart(4, "0");
      return formatTimeFilter({
        start: `${year}-01-01`,
        end: `${year}-12-31`,
      });
    }
    case "last-12m": {
      // Twelve whole calendar months through today, as Reports' 1Y counts
      // them: this month and the eleven before it, so the pill names one
      // window on every screen (w21/646).
      const first = utcDate(
        Number(today.slice(0, 4)),
        Number(today.slice(5, 7)) - 12,
        1,
      );
      const month = String(first.getUTCMonth() + 1).padStart(2, "0");
      return formatTimeFilter({
        start: `${String(first.getUTCFullYear()).padStart(4, "0")}-${month}-01`,
        end: today,
      });
    }
    default:
      return undefined;
  }
}

/**
 * The first day a budget window's `time` filter covers, or undefined for all
 * time. The first charted period starts there, often partway through
 * (w21/102).
 */
export function timeWindowStart(
  time: string | undefined,
  today: string = getFormatDate(new Date()),
): string | undefined {
  if (!time) return undefined;
  if (time === "year-1") {
    return `${String(Number(today.slice(0, 4)) - 1).padStart(4, "0")}-01-01`;
  }
  const match = /^(\d{4}-\d{2}-\d{2}) - /.exec(time);
  return match ? match[1] : undefined;
}

/**
 * The last day a budget window's `time` filter covers, or undefined for all
 * time.
 */
export function timeWindowEnd(
  time: string | undefined,
  today: string,
): string | undefined {
  if (!time) return undefined;
  if (time === "year-1") {
    return `${String(Number(today.slice(0, 4)) - 1).padStart(4, "0")}-12-31`;
  }
  const match = / - (\d{4}-\d{2}-\d{2})$/.exec(time);
  return match ? match[1] : undefined;
}

/**
 * Screen-reader summary of the budget-vs-actual chart.
 *
 * `ScrollableAxisChart` wraps the plot in `accessible` — so with no label the
 * whole group collapses to the axis and legend text and the series itself is
 * unreadable. Same shape as `incomeExpenseChartSummary`: span, totals, and the
 * one judgement the bars encode (how many periods landed on the wrong side of
 * their target).
 *
 * `undefined` when there is nothing charted: that branch renders
 * `ChartPlaceholder`, whose visible "not enough data" text is already the
 * summary, and a second one would double-announce.
 */
export function budgetChartSummary(
  series: {
    labels: string[];
    actuals: number[];
    budgets: number[];
    favorables: (boolean | null)[];
    currency: string;
    /**
     * Each period's end day, aligned with `labels`. With them a span that
     * crosses a year names the years of its first and last label ("NOV
     * 2024–SEP 2026"); without, the labels stand alone.
     */
    dates?: string[];
    /** `-1` for an income target, where missing it means falling short. */
    direction?: 1 | -1;
    /**
     * Which periods had a budget (`selectBudgetedPeriods`). Only those are
     * summed and counted: spending from before the budget existed read as
     * actual against it (w21/807). All of them when none had one yet.
     */
    budgeted?: boolean[];
  },
  t: (key: string, params?: Record<string, unknown>) => string,
): string | undefined {
  const kept = series.labels
    .map((_, index) => index)
    .filter((index) => series.budgeted?.[index] !== false);
  const pick = <T>(values: T[] | undefined) =>
    values === undefined || kept.length === 0
      ? values
      : kept.map((index) => values[index]!);
  const labels = pick(series.labels)!;
  const actuals = pick(series.actuals)!;
  const budgets = pick(series.budgets)!;
  const favorables = pick(series.favorables)!;
  const dates = pick(series.dates);
  const { currency, direction } = series;
  if (labels.length === 0) return undefined;

  // Rounded and in full: summed as floats, 10.10 + 20.20 − 30.30 was spoken
  // "−$0.0000000000000036", and the axis's short form read 222.58 as "$222.6"
  // (w21/821).
  const money = (values: number[]) =>
    formatSignedMoneyWithCurrency(
      roundMoney(
        values.reduce((sum, value) => sum + value, 0),
        currency,
      ),
      currency,
    );
  const last = labels.length - 1;
  // A year-long axis label is its own year, as is a fiscal period's ("FY2027");
  // any other gets the year of its day.
  const named = (index: number) => {
    const label = labels[index]!;
    const year = dates?.[index]?.slice(0, 4);
    return year && !/^(\d{4}$|FY)/.test(label) ? `${label} ${year}` : label;
  };
  const crossesYear =
    dates !== undefined &&
    dates[0] !== undefined &&
    dates[last] !== undefined &&
    dates[0].slice(0, 4) !== dates[last]!.slice(0, 4);
  const span =
    labels.length === 1
      ? labels[0]
      : crossesYear
        ? `${named(0)}–${named(last)}`
        : `${labels[0]}–${labels[last]}`;

  // Only an explicit `false` is unfavorable; a period the selectors could not
  // judge (no budget yet) is not counted against the target. Worded by what
  // missing the target means: spending over it, income below it (w21/457).
  const missed = favorables.filter((favorable) => favorable === false).length;

  return t("budgetChartSummary", {
    span,
    count: labels.length,
    actual: money(actuals),
    budget: money(budgets),
    missed: t(
      direction === -1 ? "budgetSummaryBelowTarget" : "budgetSummaryOverTarget",
      { count: missed },
    ),
  });
}
