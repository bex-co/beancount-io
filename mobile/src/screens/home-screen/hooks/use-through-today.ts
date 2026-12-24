import { useEffect, useMemo, useRef } from "react";
import {
  useBalanceSheetOnDayQuery,
  type BalanceSheetOnDayQuery,
} from "@/generated-graphql/graphql";
import {
  BALANCE_CONVERSION,
  VALUATION_CONVERSION,
} from "@/common/balance-util";
import { serverDay } from "@/screens/home-screen/selectors/balances-on-day";

type Read<T> = {
  data?: T;
  loading: boolean;
  error?: Error;
  refetch: () => Promise<unknown>;
};

/**
 * `history`, one of Home's balance-sheet reads, ending on the phone's `today`
 * instead of the server's (see `balances-on-day.ts`). While the two dates are
 * the same it is `history` as it stands and nothing more is sent. Both of
 * Home's reads use it, and Apollo sends their shared document once.
 */
export function useThroughToday<T>(
  ledgerId: string,
  today: string,
  history: Read<T>,
  endOnDay: (data: T, onDay: BalanceSheetOnDayQuery, today: string) => T,
): Read<T> {
  // A day that needed its own read keeps it: at 08:00 in Shanghai the dates
  // meet, but the series on screen was read while the server was a day behind.
  const neededFor = useRef("");
  const needed = today !== serverDay() || neededFor.current === today;
  const onDay = useBalanceSheetOnDayQuery({
    variables: {
      ledgerId,
      day: today,
      conversion: VALUATION_CONVERSION,
      costConversion: BALANCE_CONVERSION,
      unitsConversion: "units",
      byCostConversion: "units_by_cost",
    },
    skip: !ledgerId || !needed,
    fetchPolicy: "cache-and-network",
    notifyOnNetworkStatusChange: true,
  });

  const settled = useMemo(
    () =>
      history.data && onDay.data
        ? endOnDay(history.data, onDay.data, today)
        : history.data,
    [history.data, onDay.data, endOnDay, today],
  );
  // Until the day's first read lands, the series may be a day off. What was on
  // screen stays: the figures already drawn, or the cached ones on a cold
  // start. With neither, the card keeps its skeleton. A failed read lets the
  // series through, under the screen's stale banner.
  const shown = useRef<{ ledgerId: string; data?: T }>({ ledgerId: "" });
  let data = settled;
  if (onDay.loading && !onDay.data) {
    if (shown.current.ledgerId === ledgerId) data = shown.current.data;
    else if (!history.loading) data = undefined;
  }
  useEffect(() => {
    if (needed) neededFor.current = today;
    shown.current = { ledgerId, data };
  }, [needed, today, ledgerId, data]);

  return {
    data,
    loading: history.loading || onDay.loading,
    error: history.error ?? (history.data ? onDay.error : undefined),
    refetch: () =>
      Promise.all([history.refetch(), needed ? onDay.refetch() : undefined]),
  };
}
