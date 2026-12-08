import type {
  BarSeriesOption,
  EChartsOption,
  TooltipComponentOption,
} from "echarts";
import type { ChartInterval } from "@/common/types/chart";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import { getChartColors } from "@/common/lib/chart/color";
import {
  createCommonAxisConfig,
  createCommonGridConfig,
} from "@/common/lib/chart/cartesian-config";
import { createEmptyChartOption } from "../income-statement/date-balance-chart/utils";
import type { ChartPeriodSeries } from "./chart-period-table";

/**
 * The shape every statement chart memoizes: the framed option plus the
 * reader-facing period data and the legend's units.
 */
export interface BuiltStatementChart {
  chartOption: EChartsOption;
  periodSeries: ChartPeriodSeries[];
  units: string[];
}

/** The empty-data triple every statement chart returns for no intervals. */
export function createEmptyStatementChart(): BuiltStatementChart {
  return {
    chartOption: createEmptyChartOption(),
    periodSeries: [],
    units: [],
  };
}

/**
 * Assemble the frame every statement chart shares around its own tooltip and
 * series: scrollable currency legend, common grid, date axis with overlap
 * hiding, and the standard bar animation. The series and tooltip stay with
 * each chart — only this shell must change in one place.
 */
export function createStatementChartOption({
  dates,
  language,
  interval,
  fiscalYearEnd,
  tooltip,
  legendData,
  series,
  isDark,
}: {
  dates: string[];
  /** The reader's language, for the value axis' ticks. */
  language: string;
  interval?: ChartInterval;
  fiscalYearEnd?: FiscalYearEnd;
  tooltip: TooltipComponentOption;
  legendData: string[];
  series: BarSeriesOption[];
  /** The resolved theme (`useIsDarkTheme()`), for the series colors. */
  isDark: boolean;
}): EChartsOption {
  const { xAxis, yAxis } = createCommonAxisConfig(
    dates,
    language,
    interval,
    fiscalYearEnd,
  );

  return {
    tooltip,
    legend: {
      data: legendData,
      bottom: 0,
      type: "scroll",
      pageButtonItemGap: 5,
    },
    grid: { ...createCommonGridConfig(), right: "24px" },
    xAxis: {
      ...(xAxis as object),
      axisLabel: {
        ...((xAxis as { axisLabel?: object }).axisLabel ?? {}),
        hideOverlap: true,
      },
    },
    yAxis,
    series,
    color: getChartColors(isDark),
    animation: true,
    animationDuration: 1000,
    animationEasing: "cubicOut",
  };
}
