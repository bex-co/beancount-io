import {
  DEFAULT_CHART_INTERVAL,
  type ChartInterval,
} from "@/common/types/chart";
import type { LedgerSearchParams } from "@/common/providers/ledger-search-params-provider/context";
import type { RouterContext } from "@/common/types/router-context";
import { ledgerFilterLoaderDeps } from "@/common/lib/ledger-search-params";
import {
  availableChartIntervals,
  isFiscalInterval,
} from "@/common/lib/fava-options/fiscal-year";
import { GetLedgerDocument } from "@/graphql/definitions";
import { parseIntervalSearch } from "./view-search";

export interface ReportLoaderDeps extends LedgerSearchParams {
  interval: ChartInterval;
  conversion?: string;
}

/** Use the report URL's filters, interval and conversion when prefetching. */
export function reportIntervalLoaderDeps(search: {
  interval?: unknown;
  conversion?: string;
}): ReportLoaderDeps {
  return {
    ...ledgerFilterLoaderDeps(search),
    interval: parseIntervalSearch(search.interval) ?? DEFAULT_CHART_INTERVAL,
    ...(search.conversion === undefined
      ? {}
      : { conversion: search.conversion }),
  };
}

/**
 * The interval a report loader reads, as `useReportInterval` resolves it on
 * the page: a fiscal grouping the ledger does not offer (its fiscal year is
 * the calendar year, or has no quarters) reads Monthly, never a refused
 * request (w31-routine/223). Only a fiscal choice needs the ledger's options, which
 * the layout's loader is already reading.
 */
export async function loaderReportInterval(
  client: RouterContext["client"],
  ledgerId: string,
  interval: ChartInterval,
): Promise<ChartInterval> {
  if (!isFiscalInterval(interval)) return interval;
  const ledger = await client
    .query({ query: GetLedgerDocument, variables: { ledgerId } })
    .catch(() => null);
  const fiscalYearEnd = ledger?.data?.getLedger?.favaOptions?.fiscalYearEnd;
  return availableChartIntervals(fiscalYearEnd).includes(interval)
    ? interval
    : DEFAULT_CHART_INTERVAL;
}
