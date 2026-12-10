import {
  alignMonthlySeries,
  filterFlowSeriesByRange,
  flowAnchorMonth,
  pointsToMonthlySeries,
  type DateBalancePoint,
  type TimeRange,
} from "../../../common/series-util";

type BalanceSeries =
  ReadonlyArray<DateBalancePoint | null | undefined> | null | undefined;

/**
 * The report's anchor month ("YYYY-MM"): the month every range ends on, for
 * the chart, Cash flow, both breakdowns and Recent transactions alike.
 *
 * It is the month of the latest entry dated on or before today
 * (`latestEntryMonth`, from `useLatestEntryMonth`), never after the
 * statement's latest month. A transfer counts as an entry, so the list stays
 * on the month the chart shows even when that month's only activity is a
 * transfer (no Income/Expenses posting of its own). An entry pre-entered for
 * later does not count: the statement runs on to it through empty months, and
 * a ledger last caught up in August opened 1M on an empty December with no
 * "Showing through" note (w23-routine/320).
 *
 * Until that read lands, when it fails or finds nothing, the statement's
 * latest month stands in, capped at the current month (w21/166). Returns null
 * while the statement is unresolved.
 */
export function selectStatementAnchorMonth(
  currentMonth: string,
  latestEntryMonth: string | null,
  ...series: BalanceSeries[]
): string | null {
  let latest: string | null = null;
  for (const points of series) {
    for (const point of points ?? []) {
      if (!point?.date) {
        continue;
      }
      const month = point.date.slice(0, 7);
      if (latest === null || month > latest) {
        latest = month;
      }
    }
  }
  if (latest === null) {
    return null;
  }
  const capped = flowAnchorMonth(latest, currentMonth);
  return latestEntryMonth === null
    ? capped
    : flowAnchorMonth(latestEntryMonth, capped);
}

/**
 * The month Reports' ranges end on when it is not the current one: a ledger
 * with nothing yet this month ends them on its latest month with entries
 * (w21/166), so Spending's "This month $0.00" opened onto August's spending
 * under the same "1M" with nothing to say so (w21/727). Null when the ranges
 * end this month, for "ALL", or before the statement has loaded.
 */
export function staleAnchorMonth(
  anchorMonth: string | null,
  currentMonth: string,
  range: string,
): string | null {
  if (range === "ALL" || anchorMonth === null || anchorMonth >= currentMonth) {
    return null;
  }
  // YTD starts this January: an anchor before it is outside the range, and
  // "Showing through December" sat over an empty report every January
  // (w21/890).
  if (range === "YTD" && anchorMonth < `${currentMonth.slice(0, 4)}-01`) {
    return null;
  }
  return anchorMonth;
}

/**
 * Convert IncomeStatement series for the Reports combined chart.
 *
 * Accounting balances keep income and net profit as credits (negative). The
 * chart plots both as positive magnitudes for profitable months, so negate
 * those two series at this presentation boundary. Expenses stay as-is. Each
 * range ends on the report's `anchorMonth` (`selectStatementAnchorMonth`).
 */
export function selectIncomeExpenseChartSeries(
  currency: string,
  incomeData: BalanceSeries,
  expensesData: BalanceSeries,
  netProfitData: BalanceSeries,
  timeRange: TimeRange,
  anchorMonth: string | null,
) {
  const income = pointsToMonthlySeries(currency, incomeData).map((point) => ({
    ...point,
    value: -point.value + 0,
  }));
  const expense = pointsToMonthlySeries(currency, expensesData);
  const net = pointsToMonthlySeries(currency, netProfitData).map((point) => ({
    ...point,
    value: -point.value + 0,
  }));
  // A null anchor means the statement has no dated point to chart.
  const ranged = (series: typeof expense) =>
    anchorMonth === null
      ? []
      : filterFlowSeriesByRange(series, timeRange, anchorMonth);
  return alignMonthlySeries({
    income: ranged(income),
    expense: ranged(expense),
    net: ranged(net),
  });
}
