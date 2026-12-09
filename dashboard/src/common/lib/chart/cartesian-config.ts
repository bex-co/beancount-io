import type { EChartsOption } from "echarts";
import type { ChartInterval } from "@/common/types/chart";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import { formatDateAxis } from "./chart";
import { yAxisTickFormatter } from "./y-axis-tick-formatter";
import { defaultSplitLine } from "@/common/components/react-echarts/utils";

/**
 * Shared helper to create common chart axis configuration.
 * Used by statement charts in `features/reports` and by the ledger-data
 * budget card, so it lives in common rather than inside one feature.
 * `language` is the reader's, for the value axis' ticks (w5/1257).
 */
export function createCommonAxisConfig(
  dates: string[],
  language: string,
  interval?: ChartInterval,
  fiscalYearEnd?: FiscalYearEnd,
): {
  xAxis: EChartsOption["xAxis"];
  yAxis: EChartsOption["yAxis"];
} {
  return {
    xAxis: {
      type: "category",
      data: dates,
      axisLabel: {
        formatter: (value: string) => {
          return formatDateAxis(value, interval ?? "monthly", fiscalYearEnd);
        },
      },
      axisLine: {
        lineStyle: {
          color: "rgba(128, 128, 128, 0.2)",
          width: 1,
          type: "solid",
        },
      },
    },
    yAxis: {
      type: "value",
      axisLabel: {
        formatter: yAxisTickFormatter(language),
        fontSize: 12,
      },
      axisLine: {
        lineStyle: {
          color: "rgba(128, 128, 128, 0.2)",
          width: 1,
          type: "solid",
        },
      },
      splitLine: defaultSplitLine,
    },
  };
}

/**
 * Shared helper to create common chart grid configuration.
 */
export function createCommonGridConfig(): EChartsOption["grid"] {
  return {
    left: "0%",
    right: "0%",
    bottom: "25px",
    top: "3%",
    containLabel: true,
  };
}
