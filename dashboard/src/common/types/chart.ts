/**
 * Every interval a report can group by, in selector order (Fava 1.31's). The
 * two fiscal ones exist only on a ledger whose `fiscal-year-end` is not 12-31:
 * `availableChartIntervals` says which a ledger offers.
 */
export const CHART_INTERVALS = [
  "yearly",
  "fiscal_year",
  "quarterly",
  "fiscal_quarter",
  "monthly",
  "weekly",
  "daily",
] as const;

export type ChartInterval = (typeof CHART_INTERVALS)[number];

export const DEFAULT_CHART_INTERVAL: ChartInterval = "monthly";

/**
 * A report conversion: a presentation mode, or a currency code to convert to.
 * Any commodity code is a valid target — the balance reads convert to whatever
 * currency they are asked for — so ledgers with several operating currencies
 * can offer every one of them, not just a single hard-coded code.
 */
export type ConversionOption = "at_cost" | "at_value" | "units" | (string & {});
