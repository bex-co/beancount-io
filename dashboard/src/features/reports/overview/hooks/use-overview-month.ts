import { useMemo } from "react";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { useOptionalRead } from "@/common/hooks/use-read-failure";
import { useUrlView } from "@/common/hooks/use-url-view";
import {
  type IntervalDataSeries,
  getIntervalDates,
  resolveMovementTimeFilter,
} from "../lib/overview-utils";
import {
  dataThroughOf,
  dateForOverviewMonth,
  openingMonth,
} from "../lib/overview-month";
import {
  type RecentTransactionsScope,
  useRecentTransactions,
} from "./use-recent-transactions";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";

/**
 * The last day the ledger's data covers: its newest transaction, capped at
 * today. A month after it is incomplete, whether it is still running or the
 * ledger simply stops part-way through it. That is a fact about the ledger,
 * so it reads with no account, filter or time whatever the view's are: a
 * filter that ends before its month does, on a ledger that runs on, leaves
 * that month whole (w5/1149, w5/1255). While a read for a new day is in
 * flight, the loader's answer keeps it (see `useRecentTransactions`).
 */
export function useDataThrough(
  scope: Pick<RecentTransactionsScope, "ledgerId" | "today" | "loadedToday">,
): string {
  const { data, read } = useRecentTransactions({
    ...scope,
    account: "",
    filter: "",
    time: "",
    fetchPolicy: "cache-first",
  });
  useOptionalRead(read);
  return dataThroughOf(data?.getLedgerJournal?.data, scope.today);
}

/**
 * The month the whole Overview is showing. The page header steps it, the
 * summary describes it, and Money movement, its history and the cash-flow
 * diagram all follow it, so no two modules answer for different periods.
 *
 * It opens on the latest month, except that a ledger which stopped part-way
 * through its last month opens on the last one it finished.
 */
export function useOverviewMonth({
  income,
  expenses,
  preferActiveMonth,
  dataThrough,
  today,
  fiscalYearEnd,
}: {
  income: IntervalDataSeries;
  expenses: IntervalDataSeries;
  preferActiveMonth: boolean;
  /** The ledger's last day with data, with no filter (`useDataThrough`). */
  dataThrough: string;
  today: string;
  /** The ledger's `fiscal-year-end`, which an `FY…` Time filter is read by. */
  fiscalYearEnd: FiscalYearEnd | undefined;
}) {
  const { searchParams } = useLedgerSearchParams();
  const dates = useMemo(
    () => getIntervalDates(income, expenses),
    [expenses, income],
  );
  const months = useMemo(() => dates.map((date) => date.slice(0, 7)), [dates]);
  const hasFilters = Boolean(
    searchParams.account || searchParams.filter || searchParams.time,
  );
  // The route loader reads this month's balances by the same rule.
  const defaultDate = useMemo(
    () =>
      openingMonth({
        income,
        expenses,
        preferActiveMonth,
        hasFilters,
        dataThrough,
        today,
        dates,
      }),
    [
      income,
      expenses,
      preferActiveMonth,
      hasFilters,
      dates,
      dataThrough,
      today,
    ],
  );
  const [selectedMonth, selectMonth] = useUrlView(
    "/ledger/$ledgerOwner/$ledgerName/",
    months,
    defaultDate.slice(0, 7),
    "month",
    { writeFallback: true },
  );
  const selectedDate =
    dateForOverviewMonth(dates, selectedMonth) ?? defaultDate;
  // The month as a time filter, narrowed to the dashboard's own Time filter.
  const timeFilter = selectedDate
    ? resolveMovementTimeFilter(
        selectedDate,
        searchParams.time || undefined,
        fiscalYearEnd,
        today,
      )
    : "";

  return {
    dates,
    selectedDate,
    setSelectedDate: (date: string) => selectMonth(date.slice(0, 7)),
    timeFilter,
  };
}
