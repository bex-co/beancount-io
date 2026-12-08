import { useBalanceSheetQuery } from "@/generated-graphql/graphql";
import { VALUATION_CONVERSION } from "@/common/balance-util";

/** Pinned for offline cold start — see m34 fetch-policy audit. */
const BALANCE_SHEET_FETCH_POLICY = "cache-and-network" as const;

/**
 * Balance sheet for a ledger: net-worth / assets / liabilities series plus the
 * assets & liabilities hierarchy trees, with commodity holdings valued at
 * market ({@link VALUATION_CONVERSION}). `time` scopes the series (e.g. a
 * Fava-style range string); omit it for the full history the range pills slice.
 */
export const useBalanceSheet = (ledgerId: string, time?: string) => {
  const { loading, data, error, refetch } = useBalanceSheetQuery({
    variables: { ledgerId, time, conversion: VALUATION_CONVERSION },
    skip: !ledgerId,
    fetchPolicy: BALANCE_SHEET_FETCH_POLICY,
    // Report refetch loading transitions so Home never subtracts a refetched
    // market total from an in-flight cost basis read (w23-routine/285).
    notifyOnNetworkStatusChange: true,
  });
  return { loading, data, error, refetch };
};
