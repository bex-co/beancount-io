import { useBalanceSheetQuery } from "@/generated-graphql/graphql";
import { VALUATION_CONVERSION } from "@/common/balance-util";
import { useThroughToday } from "@/screens/home-screen/hooks/use-through-today";
import { marketOnDay } from "@/screens/home-screen/selectors/balances-on-day";

/** Pinned for offline cold start — see m34 fetch-policy audit. */
const BALANCE_SHEET_FETCH_POLICY = "cache-and-network" as const;

/**
 * Balance sheet for a ledger: net-worth / assets / liabilities series plus the
 * assets & liabilities hierarchy trees, with commodity holdings valued at
 * market ({@link VALUATION_CONVERSION}). The series cover the full history the
 * range pills slice, and this month's point is the balance on `today`.
 */
export const useBalanceSheet = (ledgerId: string, today: string) => {
  const history = useBalanceSheetQuery({
    variables: { ledgerId, conversion: VALUATION_CONVERSION },
    skip: !ledgerId,
    fetchPolicy: BALANCE_SHEET_FETCH_POLICY,
    // Report refetch loading transitions so Home never subtracts a refetched
    // market total from an in-flight cost basis read (w23-routine/285).
    notifyOnNetworkStatusChange: true,
  });
  return useThroughToday(ledgerId, today, history, marketOnDay);
};
