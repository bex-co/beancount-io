import { useCallback, useMemo } from "react";
import { addDays, format, parseISO } from "date-fns";
import { useQuery } from "@apollo/client/react";
import { GetLedgerIntervalTotalsDocument } from "@/graphql/definitions";
import { useFormatNumber } from "@/common/hooks/use-format-number";
import {
  currencyMinorDigits,
  fractionDigitsOf,
} from "@/common/lib/format/format-number";
import {
  absDecimalNumber,
  isPositiveDecimalNumber,
  negateDecimalNumber,
} from "@/common/lib/beancount/decimal-number";
import { lostReadError } from "@/common/hooks/use-read-failure";
import type { ConversionOption } from "@/common/types/chart";
import {
  END_OF_YEAR,
  type FiscalYearEnd,
} from "@/common/lib/fava-options/fiscal-year";
import {
  type BudgetAccountSpan,
  budgetChartInterval,
  budgetEnd,
  budgetGroupDirection,
  budgetHeadlinePeriod,
  budgetHistoryAsRead,
  budgetPeriodInProgress,
  budgetPeriodStart,
  budgetSpanEnded,
  budgetSpanStart,
  budgetVariance,
  calculateBudgetForInterval,
  parseBudgetAmount,
  readSparseBalanceAmount,
} from "./budget-utils";
import type { BudgetGroup } from "./types";

/**
 * One plotted period: its target (none before the first one was set, nor once
 * the budget ended at its account's close) and actual.
 */
export interface BudgetPeriodRow {
  date: string;
  budget: string | null;
  actual: string;
}

export type BudgetVarianceStatus = "above" | "below" | "on" | "progress";

/**
 * Why the summarised period has no target: the first target is dated after
 * it, or the budget `ended` before it began, when its account closed
 * (w1/470). `date` is that target's date or the budget's last day.
 */
export interface BudgetNoTargetReason {
  date: string;
  ended: boolean;
}

/**
 * Everything one budget says for one period: the periods behind its chart,
 * and the period it is summarised by — the one containing `asOf` (today,
 * or for a ledger that stopped, the end of its last whole month), or under
 * "Last year" that year's last. The summary row and the budget's own card
 * read the same query and the same numbers, so they never disagree.
 */
export function useBudgetSnapshot({
  group,
  ledgerId,
  conversion,
  primaryCurrency,
  time,
  asOf: asOfDay,
  incomeRoot,
  accounts,
  fiscalYearEnd = END_OF_YEAR,
}: {
  group: BudgetGroup;
  ledgerId: string;
  conversion: ConversionOption;
  primaryCurrency: string;
  time?: string;
  /** The ledger's income root (`name_income`): a budget under it is a target to earn. */
  incomeRoot: string;
  /** Defaults to today. */
  asOf?: string;
  /**
   * The accounts the ledger opens and their closes: the budget counts only
   * through the last close at or under its account (`budgetEnd`, w1/470).
   * Unknown, it runs on.
   */
  accounts?: readonly BudgetAccountSpan[];
  fiscalYearEnd?: FiscalYearEnd;
}) {
  const formatNum = useFormatNumber();
  const today = format(new Date(), "yyyy-MM-dd");
  const asOf = asOfDay ?? today;
  const chartInterval = budgetChartInterval(group.interval, fiscalYearEnd);

  const { exact: currentBudgetValue, currency: budgetCurrency } = useMemo(
    () => parseBudgetAmount(group.amount),
    [group.amount],
  );
  const displayCurrency = budgetCurrency || group.currency || primaryCurrency;
  const displayDirection = budgetGroupDirection(group, incomeRoot);
  const displayBudgetValue = absDecimalNumber(currentBudgetValue);
  // The targets the card prorates; on the income root every one is a target
  // to earn, whichever sign its line was written with (w1/455).
  const budgetHistory = useMemo(
    () =>
      budgetHistoryAsRead(group, incomeRoot).filter((entry) =>
        budgetChartInterval(entry.interval, fiscalYearEnd),
      ),
    [group, incomeRoot, fiscalYearEnd],
  );
  // The budget's last day, once its account and every account under it are
  // closed; nothing after it is budgeted, as in `bea report budget` (w1/470).
  const endsOn = useMemo(
    () => (accounts ? budgetEnd(group.account, accounts) : null),
    [accounts, group.account],
  );
  // The span's first day: its first period holds only the days from it, and
  // is budgeted for those days alone, not for the whole period (w5/1251).
  const windowStart = budgetSpanStart(time);
  /** Whether the period ending on `end` begins after the budget ended. */
  const endedBefore = useCallback(
    (end: string) =>
      !!chartInterval &&
      endsOn !== null &&
      endsOn <
        budgetPeriodStart(end, chartInterval, windowStart, fiscalYearEnd),
    [endsOn, chartInterval, windowStart, fiscalYearEnd],
  );

  const read = useQuery(GetLedgerIntervalTotalsDocument, {
    variables: {
      ledgerId,
      accountName: group.account,
      interval: chartInterval ?? group.interval,
      conversion,
      time,
    },
    skip: !ledgerId || !group.account || !chartInterval,
    fetchPolicy: "cache-first",
  });
  // Totals already read for this span stay while they are read again and when
  // that fails, which the budget's card reports.
  const { data } = read;
  const loading = read.loading && !data;
  const error = lostReadError(read);

  const chartData = useMemo(
    () =>
      (chartInterval ? (data?.getLedgerIntervalTotals ?? []) : []).map(
        (item) => ({
          date: item.date,
          balance: item.balance as Record<string, unknown>,
          accountBalances: item.accountBalances as Record<string, unknown>,
        }),
      ),
    [data, chartInterval],
  );

  // A commodity is shown at the finest precision the ledger recorded for this
  // budget's targets and actuals, so 0.0004 BTC is not read as 0 BTC (w4/m45).
  // ISO currencies keep their minor units.
  const quantityDigits = Math.max(
    ...budgetHistory.map((entry) =>
      fractionDigitsOf(entry.amount.trim().split(/\s+/)[0]),
    ),
    ...chartData.map((item) =>
      fractionDigitsOf(String(item.balance[displayCurrency])),
    ),
  );
  // Prorated targets round once to the precision amounts are written at —
  // an ISO currency's minor units, else at least the formatter's three
  // commodity digits — or the recorded digits when those are finer (w4/m55).
  const amountDigits = Math.max(
    quantityDigits,
    currencyMinorDigits(displayCurrency) ?? 3,
  );

  // A period that ended before the first target was set had no target: it
  // is drawn as a gap, not as a target of zero.
  const firstTargetDate = useMemo(
    () =>
      budgetHistory.reduce(
        (first, entry) =>
          first === "" || entry.date < first ? entry.date : first,
        "",
      ),
    [budgetHistory],
  );

  /**
   * Every plotted period with its effective target and actual. The chart draws
   * from this and so does the table below it, so the readable values are the
   * ones on the canvas rather than a second calculation.
   */
  const periodRows = useMemo(
    (): BudgetPeriodRow[] =>
      chartInterval
        ? chartData.map((item) => {
            const budget = calculateBudgetForInterval(
              item.date,
              chartInterval,
              budgetHistory,
              amountDigits,
              endsOn,
              windowStart,
              fiscalYearEnd,
            );
            return {
              date: item.date,
              budget:
                (firstTargetDate !== "" && item.date < firstTargetDate) ||
                endedBefore(item.date)
                  ? null
                  : displayDirection < 0
                    ? negateDecimalNumber(budget)
                    : budget,
              actual:
                readSparseBalanceAmount(
                  item.balance,
                  displayCurrency,
                  displayDirection,
                ) ?? "0",
            };
          })
        : [],
    [
      chartData,
      displayCurrency,
      displayDirection,
      budgetHistory,
      chartInterval,
      amountDigits,
      firstTargetDate,
      endsOn,
      endedBefore,
      windowStart,
      fiscalYearEnd,
    ],
  );

  const showNumber = useCallback(
    // The group's precision limits rounding across all rows. It isn't the
    // recorded scale of each target, actual, or variance.
    (value: string) => formatNum(value, displayCurrency, quantityDigits, 0),
    [formatNum, displayCurrency, quantityDigits],
  );
  const showAmount = useCallback(
    (value: string) => `${showNumber(value)} ${displayCurrency}`,
    [showNumber, displayCurrency],
  );

  // The headline describes the period containing `asOf`, not whichever
  // bucket the selected span happens to end on: "This year" ends in
  // December, and a rolling window clips (and so prorates) the current month.
  // A period the span begins inside is read for the days in the span, on
  // both sides: its bucket holds only those, so its target does too
  // (w5/1251). The span's end is weighed against today, not `asOf`: Last
  // year on a ledger that stopped in its October has still ended.
  const spanEnded = budgetSpanEnded(time, today);
  // A span that ended ("Last year") is summarised by its period holding the
  // summarised day when it has one — a ledger that stopped in October is
  // read for its last whole month, not for the empty December after it —
  // and otherwise by its last period.
  const headline = useMemo(() => {
    if (!chartInterval) return null;
    const ends = chartData.map((item) => item.date);
    if (spanEnded) {
      const holding = ends.findIndex(
        (end) =>
          end >= asOf &&
          budgetPeriodStart(end, chartInterval, null, fiscalYearEnd) <= asOf,
      );
      if (holding !== -1) return { end: ends[holding], bucket: holding };
    }
    return budgetHeadlinePeriod(
      ends,
      chartInterval,
      asOf,
      spanEnded,
      fiscalYearEnd,
    );
  }, [chartData, chartInterval, asOf, spanEnded, fiscalYearEnd]);

  const latestActual = useMemo(() => {
    if (chartData.length === 0 || headline === null) return null;
    // A bucket missing for the current period means nothing was posted yet.
    if (headline.bucket === null) return "0";
    return readSparseBalanceAmount(
      chartData[headline.bucket].balance,
      displayCurrency,
      displayDirection,
    );
  }, [chartData, headline, displayCurrency, displayDirection]);

  // A budget that ended before the period began has no target in it, and
  // that outranks a first target dated later, which then never applies.
  const noTarget = useMemo((): BudgetNoTargetReason | null => {
    if (headline === null) return null;
    if (endsOn !== null && endedBefore(headline.end)) {
      return { date: endsOn, ended: true };
    }
    if (firstTargetDate > headline.end) {
      return { date: firstTargetDate, ended: false };
    }
    return null;
  }, [headline, endsOn, endedBefore, firstTargetDate]);

  // Under "Last year" the header claims that period's target, which only the
  // period's own read can supply. While that read is pending or has failed,
  // the latest configured budget is not an answer — it showed 200 USD for a
  // year whose target was 0 — so the value stays unknown instead.
  const comparisonBudgetValue = useMemo((): string | null => {
    if (!chartInterval) return null;
    if (spanEnded && (loading || error)) return null;
    if (noTarget !== null) return null;
    if (headline === null) return spanEnded ? null : displayBudgetValue;
    return absDecimalNumber(
      calculateBudgetForInterval(
        headline.end,
        chartInterval,
        budgetHistory,
        amountDigits,
        endsOn,
        windowStart,
        fiscalYearEnd,
      ),
    );
  }, [
    headline,
    noTarget,
    endsOn,
    windowStart,
    displayBudgetValue,
    chartInterval,
    fiscalYearEnd,
    budgetHistory,
    amountDigits,
    spanEnded,
    loading,
    error,
  ]);

  const variance = useMemo(() => {
    if (latestActual === null || comparisonBudgetValue === null) return null;
    return budgetVariance(latestActual, comparisonBudgetValue);
  }, [latestActual, comparisonBudgetValue]);

  // The budget can stop within a calendar period when its account closes.
  // Until then the variance has a verdict only once the actual is above target.
  const inProgress =
    headline !== null &&
    budgetPeriodInProgress(headline.end, asOf, today, endsOn);
  const varianceStatus = useMemo((): BudgetVarianceStatus | null => {
    if (variance === null) return null;
    const above = isPositiveDecimalNumber(variance);
    if (inProgress && !above) return "progress";
    if (above) return "above";
    if (variance.startsWith("-")) return "below";
    return "on";
  }, [variance, inProgress]);

  const isFavorable =
    varianceStatus === "on" ||
    varianceStatus === "progress" ||
    (displayDirection > 0
      ? varianceStatus === "below"
      : varianceStatus === "above");

  const progressPercent =
    latestActual !== null &&
    comparisonBudgetValue !== null &&
    isPositiveDecimalNumber(comparisonBudgetValue)
      ? Math.max(
          0,
          (Number(latestActual) / Number(comparisonBudgetValue)) * 100,
        )
      : null;

  // The summarised period's first day, so it can be named ("September
  // 2025", or its days when the span cuts it off); unknown until the read
  // settles.
  const headlineStart =
    headline === null || !chartInterval
      ? null
      : budgetPeriodStart(
          headline.end,
          chartInterval,
          windowStart,
          fiscalYearEnd,
        );

  return {
    read,
    loading,
    error,
    chartInterval,
    chartData,
    periodRows,
    displayCurrency,
    displayDirection,
    quantityDigits,
    showNumber,
    showAmount,
    spanEnded,
    headline,
    headlineStart,
    latestActual,
    noTarget,
    comparisonBudgetValue,
    variance,
    varianceStatus,
    isFavorable,
    progressPercent,
    inProgress,
    endsOn,
    asOf,
    today,
  };
}

/**
 * The day a budget page summarises. Today, unless the ledger has gone quiet
 * (its last entry more than 45 days back, as Overview decides): then the end
 * of the last month its data covers whole, so every budget is read for a
 * period that has data, not for an empty current one.
 */
export function budgetSummaryDay(
  today: string,
  dataThrough: string | null,
): string {
  if (!dataThrough || dataThrough >= today) return today;
  const quietDays =
    (parseISO(today).getTime() - parseISO(dataThrough).getTime()) / 86_400_000;
  if (quietDays <= 45) return today;
  const next = addDays(parseISO(dataThrough), 1);
  // The data reaches the month's last day: that month is whole.
  if (next.getDate() === 1) return dataThrough;
  return format(
    addDays(parseISO(format(next, "yyyy-MM-01")), -1),
    "yyyy-MM-dd",
  );
}

/** A budget's identity on the page: one per account and currency. */
export const budgetKey = (group: BudgetGroup) =>
  `${group.account}::${group.currency}`;

/** The status words, coloured by whether the result is good for the account. */
export function varianceTone(status: string | null, favorable: boolean) {
  if (status === "on" || status === "progress")
    return "border-muted-foreground/25 bg-muted text-muted-foreground";
  return favorable
    ? "border-emerald-600/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
    : "border-red-600/30 bg-red-500/10 text-red-800 dark:text-red-300";
}
