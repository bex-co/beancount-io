import type {
  GetLedgerNetWorthOnDayQuery,
  GetLedgerOverviewValuationQuery,
} from "@/graphql/definitions";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import { endSeriesOnDay } from "../../lib/reader-day";
import { overviewQueryDefaults } from "../constants";
import type { DataSeries } from "./overview-utils";

/** The day of `dayApart`, and the balances read for it once they arrive. */
export type NetWorthOnDay = {
  day: string | undefined;
  read: GetLedgerNetWorthOnDayQuery | undefined;
  fiscalYearEnd: FiscalYearEnd | undefined;
};

/** A net worth series, ending on the reader's day. */
export function netWorthThrough<T extends DataSeries[number]>(
  series: T[],
  basis: keyof GetLedgerNetWorthOnDayQuery,
  { day, read, fiscalYearEnd }: NetWorthOnDay,
): T[] {
  if (!day || !read) return series;
  return endSeriesOnDay(
    series,
    read[basis].netWorthData.at(-1)?.balance,
    day,
    overviewQueryDefaults.interval,
    fiscalYearEnd,
  );
}

/** A valuation read, its net worth ending on the reader's day. */
export function valuationThrough(
  data: GetLedgerOverviewValuationQuery | undefined,
  onDay: NetWorthOnDay,
): GetLedgerOverviewValuationQuery | undefined {
  if (!data || !onDay.day || !onDay.read) return data;
  const { market, held } = data;
  return {
    ...data,
    market: {
      ...market,
      netWorthData: netWorthThrough(market.netWorthData, "market", onDay),
    },
    held: {
      ...held,
      netWorthData: netWorthThrough(held.netWorthData, "held", onDay),
    },
  };
}
