import type { EChartsOption } from "echarts";
import { ReactECharts } from "@/common/components/react-echarts";
import {
  useLegendSelection,
  type LegendSelectionProps,
} from "../lib/legend-selection";
import { ChartPeriodTable, type ChartPeriodSeries } from "./chart-period-table";

export interface ReportChartFrameProps extends LegendSelectionProps {
  /** Interval points; only their dates reach the reader's period table. */
  data: Array<{ date: string }>;
  chartOption: EChartsOption;
  units: string[];
  primarySeries: string;
  periodSeries: ChartPeriodSeries[];
  /** The chart's heading; names its keyboard- and reader-readable period data. */
  labelledBy?: string;
}

/**
 * The shell every statement chart renders: legend-aware ECharts canvas with
 * the reader's period data beside it. Keeps the legend behavior (w4/997,
 * w4/1024) identical across charts by construction.
 */
export function ReportChartFrame({
  data,
  chartOption,
  units,
  primarySeries,
  periodSeries,
  labelledBy,
  legendSelection,
  onLegendSelectionChange,
}: ReportChartFrameProps) {
  // The reader's units, else the primary unit, else the first unit the chart
  // has: a scope without the primary unit must not start all hidden (w4/997).
  const { chartOption: option, onLegendSelectChanged } = useLegendSelection(
    chartOption,
    units,
    primarySeries,
    { legendSelection, onLegendSelectionChange },
  );

  return (
    <div className="w-full">
      <ReactECharts
        option={option}
        style={{ height: "250px", width: "100%" }}
        className="w-full"
        onLegendSelectChanged={onLegendSelectChanged}
      />
      {labelledBy && (
        <ChartPeriodTable
          data={data}
          series={periodSeries}
          labelledBy={labelledBy}
        />
      )}
    </div>
  );
}
