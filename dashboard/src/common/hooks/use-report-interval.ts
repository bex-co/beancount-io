import { DEFAULT_CHART_INTERVAL } from "@/common/types/chart";
import { availableChartIntervals } from "@/common/lib/fava-options/fiscal-year";
import { useFiscalYearEnd } from "./use-fiscal-year-end";
import { useUrlView } from "./use-url-view";

/**
 * A report's grouping interval, held in `?interval=` beside its selected
 * chart: a shared scope edit unmounts the page at the ledger layout boundary,
 * and an interval in page state came back Monthly after every one (w4/m57).
 * Only the intervals this ledger offers count: a stale `?interval=fiscal_year`
 * on a calendar-year ledger reads Monthly instead of a refused report
 * (w31-routine/223).
 */
export function useReportInterval(from: string) {
  return useUrlView(
    from,
    availableChartIntervals(useFiscalYearEnd()),
    DEFAULT_CHART_INTERVAL,
    "interval",
  );
}
