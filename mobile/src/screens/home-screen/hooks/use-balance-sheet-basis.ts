import { useBalanceSheetBasisQuery } from "@/generated-graphql/graphql";
import { BALANCE_CONVERSION } from "@/common/balance-util";
import { useThroughToday } from "@/screens/home-screen/hooks/use-through-today";
import { basisOnDay } from "@/screens/home-screen/selectors/balances-on-day";

/** Same policy as the market read it explains — see m34 fetch-policy audit. */
const BALANCE_SHEET_BASIS_FETCH_POLICY = "cache-and-network" as const;

/**
 * The Home series again, at cost and in units: what Home's market figures are
 * measured against. The cost read is the cost basis beside Net Worth; the units
 * read says which commodities each total holds, so its caption can say which
 * it priced (see `selectValuation`).
 */
export const useBalanceSheetBasis = (ledgerId: string, today: string) => {
  const history = useBalanceSheetBasisQuery({
    variables: {
      ledgerId,
      costConversion: BALANCE_CONVERSION,
      unitsConversion: "units",
      // Which units were held with a cost, so a caption tells a lot's cost
      // currency from cash of the same currency (w21/554, w21/556).
      byCostConversion: "units_by_cost",
    },
    skip: !ledgerId,
    fetchPolicy: BALANCE_SHEET_BASIS_FETCH_POLICY,
    // Report refetch loading transitions so Home never pairs an in-flight
    // basis read with a freshly refetched market total (w23-routine/285).
    notifyOnNetworkStatusChange: true,
  });
  return useThroughToday(ledgerId, today, history, basisOnDay);
};
