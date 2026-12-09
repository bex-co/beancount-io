import type { EChartsOption } from "echarts";
import { Check } from "lucide-react";
import { useHydrated } from "@tanstack/react-router";
import { ReactECharts } from "@/common/components/react-echarts";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { cn } from "@/common/lib/utils/utils";
import type { ChartInterval } from "@/common/types/chart";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import {
  useLegendSelection,
  type LegendSelectionProps,
} from "../lib/legend-selection";
import { ChartPeriodTable, type ChartPeriodSeries } from "./chart-period-table";

export interface ReportChartFrameProps extends LegendSelectionProps {
  /** Interval points; only their dates reach the reader's period table. */
  data: Array<{ date: string }>;
  interval: ChartInterval;
  fiscalYearEnd?: FiscalYearEnd;
  chartOption: EChartsOption;
  units: string[];
  primarySeries: string;
  periodSeries: ChartPeriodSeries[];
  className?: string;
  /** The chart's heading; names its keyboard- and reader-readable period data. */
  labelledBy?: string;
}

/**
 * Statement and account charts share their unit controls and period data.
 */
export function ReportChartFrame({
  data,
  interval,
  fiscalYearEnd,
  chartOption,
  units,
  primarySeries,
  periodSeries,
  className,
  labelledBy,
  legendSelection,
  onLegendSelectionChange,
}: ReportChartFrameProps) {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  const {
    chartOption: option,
    selected,
    toggleUnit,
  } = useLegendSelection(chartOption, units, primarySeries, {
    legendSelection,
    onLegendSelectionChange,
  });
  const palette =
    Array.isArray(option.color) &&
    option.color.every((color) => typeof color === "string")
      ? option.color
      : [];
  // In stacked charts the colors belong to accounts or activities, while
  // the controls select units. A swatch is only a key for a unit's own series.
  const hasUnitColors =
    palette.length > 0 &&
    Array.isArray(option.series) &&
    option.series.length === units.length &&
    option.series.every(
      (series, index) =>
        series.name === units[index] &&
        (!("itemStyle" in series) || series.itemStyle?.color === undefined),
    );

  return (
    <div className={cn("w-full", className)}>
      {/* ECharts merges series across options. A new unit list needs a new
          plot so units removed by conversion cannot stay visible. */}
      <ReactECharts
        key={JSON.stringify(units)}
        option={option}
        style={{ height: "250px", width: "100%" }}
        className="w-full"
      />
      {units.length > 0 && (
        <div
          role="group"
          aria-label={t("page.reports.chartUnits")}
          className="flex min-w-0 flex-wrap gap-2 py-2"
        >
          {units.map((unit, index) => (
            <Button
              key={unit}
              type="button"
              variant={selected[unit] ? "secondary" : "outline"}
              size="sm"
              aria-pressed={selected[unit]}
              disabled={!hydrated}
              onClick={() => toggleUnit(unit)}
              className="h-auto min-h-8 max-w-full border py-1 text-xs whitespace-normal aria-pressed:forced-selected pointer-coarse:min-h-11"
            >
              <Check
                aria-hidden="true"
                className={cn("size-3.5", !selected[unit] && "invisible")}
              />
              {hasUnitColors && (
                <span
                  aria-hidden="true"
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: palette[index % palette.length] }}
                />
              )}
              <bdi className="min-w-0 break-all">{unit}</bdi>
            </Button>
          ))}
        </div>
      )}
      {labelledBy && (
        <ChartPeriodTable
          data={data}
          interval={interval}
          fiscalYearEnd={fiscalYearEnd}
          series={periodSeries}
          labelledBy={labelledBy}
        />
      )}
    </div>
  );
}
