type BalancePoint = {
  balance: Record<string, unknown>;
};

type AccountReportData = {
  accountBalanceData?: BalancePoint[] | null;
  intervalTotalsData?: BalancePoint[] | null;
  linechartData?: BalancePoint[] | null;
};

function hasNonZeroBalance(point: BalancePoint): boolean {
  return Object.values(point.balance).some((amount) => {
    const numeric = Number(amount);
    return Number.isFinite(numeric) && numeric !== 0;
  });
}

/** Classify zero aggregates using the report's entry-dated series. */
export function getAccountChartState(
  report: AccountReportData | null | undefined,
): "values" | "empty" | "within-period" | "zero-in-conversion" {
  if (
    report?.accountBalanceData?.some(hasNonZeroBalance) ||
    report?.intervalTotalsData?.some(hasNonZeroBalance)
  ) {
    return "values";
  }

  const entries = report?.linechartData;
  if (!entries?.length) return "empty";

  return entries.some(hasNonZeroBalance)
    ? "within-period"
    : "zero-in-conversion";
}
