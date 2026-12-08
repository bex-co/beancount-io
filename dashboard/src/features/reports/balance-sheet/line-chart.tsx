import { useMemo } from "react";
import { ReactECharts } from "@/common/components/react-echarts";
import { useFormatNumber } from "@/common/hooks/use-format-number";
import { useFiscalYearEnd } from "@/common/hooks/use-fiscal-year-end";
import { useIsDarkTheme } from "@/common/hooks/use-theme";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  negateDecimalNumber,
  parseDecimalNumber,
} from "@/common/lib/beancount/decimal-number";
import { fractionDigitsOf } from "@/common/lib/format/format-number";
import { defaultSplitLine } from "@/common/components/react-echarts/utils";
import type {
  EChartsOption,
  TooltipComponentFormatterCallback,
  TooltipComponentFormatterCallbackParams,
} from "echarts";
import type { DateAndBalance } from "@/graphql/definitions";
import { sortUsdFirst } from "@/common/lib/utils/sort";
import { getChartColors } from "@/common/lib/chart/color";
import type { ChartInterval } from "@/common/types/chart";
import {
  formatDateAxis,
  smallValueAxisScale,
  yAxisTickFormatter,
} from "@/common/lib/chart/chart";
import { CONFINED_TOOLTIP } from "@/common/lib/chart/tooltip";
import {
  ChartPeriodTable,
  type ChartPeriodSeries,
} from "../components/chart-period-table";
import {
  useLegendSelection,
  type LegendSelectionProps,
} from "../lib/legend-selection";

interface LineChartProps extends LegendSelectionProps {
  data: DateAndBalance[];
  className?: string;
  interval?: ChartInterval;
  primarySeries?: string;
  inverted?: boolean;
  labelledBy?: string;
}

const styles = { height: "250px", width: "100%" };
const AXIS_GAP = 0.1;

/**
 * Net Worth Line Chart Component
 * Displays net worth data as a line chart with legend controls
 */
export function LineChart({
  data,
  className,
  interval,
  primarySeries = "USD",
  inverted,
  labelledBy,
  legendSelection,
  onLegendSelectionChange,
}: LineChartProps) {
  const formatNum = useFormatNumber();
  const fiscalYearEnd = useFiscalYearEnd();
  const { language } = useTranslations().i18n;
  const isDark = useIsDarkTheme();
  const built = useMemo((): {
    chartOption: EChartsOption;
    periodSeries: ChartPeriodSeries[];
    commodities: string[];
  } => {
    if (!data || data.length === 0) {
      return {
        chartOption: { series: [] },
        periodSeries: [],
        commodities: [],
      };
    }

    const allCommodities = new Set<string>();
    data.forEach((item) => {
      Object.keys(item.balance).forEach((key) => allCommodities.add(key));
    });

    const commodities = sortUsdFirst(Array.from(allCommodities), primarySeries);

    let low = Infinity;
    let high = -Infinity;
    let smallestSeriesMagnitude = Infinity;
    const series = commodities.map((commodity) => {
      let magnitude = 0;
      const points = data.map((item) => {
        const amount = parseFloat((item.balance[commodity] as string) || "0");
        const value = inverted ? -amount : amount;
        if (Number.isFinite(value)) {
          low = Math.min(low, value);
          high = Math.max(high, value);
          magnitude = Math.max(magnitude, Math.abs(value));
        }
        return [item.date, value] as [string, number];
      });
      if (magnitude > 0) {
        smallestSeriesMagnitude = Math.min(smallestSeriesMagnitude, magnitude);
      }
      return {
        name: commodity,
        type: "line" as const,
        data: points,
        step: "end" as const,
        symbol: "circle",
        symbolSize: 6,
        lineStyle: { width: 2 },
      };
    });
    // The legend can leave just the smallest series on the shared axis.
    const axisScale = smallValueAxisScale(smallestSeriesMagnitude);
    const tickFormatter = yAxisTickFormatter(language);
    const formatTick =
      axisScale === 1
        ? tickFormatter
        : (value: number | string) => tickFormatter(Number(value) / axisScale);
    const gap = (high - low) * AXIS_GAP;
    const allZero = low === 0 && high === 0;

    // Prepare x-axis data (dates)
    const dates = data.map((item) => item.date);

    // The plotted points are doubles, which cannot hold every ledger quantity
    // (9007199254740993.125 becomes …994; a 24-place fraction rounds away).
    // The table and tooltip read the ledger's own decimal instead, inverted
    // exactly when the chart inverts, with the plotted zero for a gap
    // (w4/1001).
    const exactOf = (item: DateAndBalance, commodity: string) => {
      const exact =
        parseDecimalNumber(String(item.balance[commodity] ?? "0")) ?? "0";
      return inverted ? negateDecimalNumber(exact) : exact;
    };
    const sourceText = new Map<string, string>();
    data.forEach((item) => {
      commodities.forEach((commodity) => {
        sourceText.set(
          `${item.date}\u0000${commodity}`,
          exactOf(item, commodity),
        );
      });
    });

    return {
      commodities,
      periodSeries: commodities.map((commodity) => ({
        unit: commodity,
        values: data.map((item) => exactOf(item, commodity)),
      })),
      chartOption: {
        tooltip: {
          ...CONFINED_TOOLTIP,
          trigger: "axis",
          axisPointer: {
            type: "cross",
            snap: true,
          },
          formatter: ((params: TooltipComponentFormatterCallbackParams) => {
            if (Array.isArray(params)) {
              // For axis tooltips, the axis value is typically the name of the first param
              const date = formatDateAxis(
                params[0].name,
                interval ?? "monthly",
                fiscalYearEnd,
              );
              let tooltip = `<div style="font-weight: bold; margin-bottom: 8px;">${date}</div>`;
              params.forEach((param) => {
                if (
                  param.value &&
                  Array.isArray(param.value) &&
                  param.value[1] !== 0
                ) {
                  const exact =
                    sourceText.get(`${param.name}\u0000${param.seriesName}`) ??
                    (param.value[1] as number) / axisScale;
                  tooltip += `<div style="margin: 4px 0;">
                  <span style="display: inline-block; width: 10px; height: 10px; background-color: ${param.color || "#000"}; margin-right: 8px; border-radius: 50%;"></span>
                  ${param.seriesName || "Unknown"}: ${formatNum(exact, param.seriesName, fractionDigitsOf(exact))}
                </div>`;
                }
              });
              return tooltip;
            }
            return "";
          }) as TooltipComponentFormatterCallback<TooltipComponentFormatterCallbackParams>,
        },
        legend: {
          data: commodities,
          bottom: 0,
          type: "scroll",
          pageButtonItemGap: 5,
        },
        grid: {
          left: "0%",
          right: "24px",
          bottom: "25",
          top: "3%",
          containLabel: true,
        },
        color: getChartColors(isDark),
        xAxis: {
          type: "category",
          data: dates,
          axisLabel: {
            hideOverlap: true,
            formatter: (value: string) => {
              return formatDateAxis(
                value,
                interval ?? "monthly",
                fiscalYearEnd,
              );
            },
          },
          axisPointer: {
            snap: true,
          },
        },
        yAxis: {
          type: "value",
          splitLine: defaultSplitLine,
          axisLabel: { formatter: formatTick },
          axisPointer: {
            snap: true,
            label: {
              formatter:
                axisScale === 1
                  ? undefined
                  : ({ value }) => formatTick(String(value)),
            },
          },
          // ECharts rounds the padded ends to its tick interval. Zero is a
          // whole tick when padding would cross it. A flat zero needs room
          // on both sides so its marker does not sit on the frame.
          scale: true,
          boundaryGap: [`${AXIS_GAP * 100}%`, `${AXIS_GAP * 100}%`],
          min: allZero ? -1 : low > 0 && low < gap ? 0 : undefined,
          max: allZero ? 1 : high < 0 && -high < gap ? 0 : undefined,
        },
        series:
          axisScale === 1
            ? series
            : series.map((line) => ({
                ...line,
                data: line.data.map(([date, value]): [string, number] => [
                  date,
                  value * axisScale,
                ]),
              })),
        animation: true,
        animationDuration: 1000,
        animationEasing: "cubicOut",
      },
    };
  }, [
    data,
    interval,
    fiscalYearEnd,
    language,
    primarySeries,
    inverted,
    formatNum,
    isDark,
  ]);

  const { chartOption, onLegendSelectChanged } = useLegendSelection(
    built.chartOption,
    built.commodities,
    primarySeries,
    { legendSelection, onLegendSelectionChange },
  );

  return (
    <div className={className}>
      <ReactECharts
        option={chartOption}
        style={styles}
        onLegendSelectChanged={onLegendSelectChanged}
      />
      {labelledBy && (
        <ChartPeriodTable
          data={data}
          series={built.periodSeries}
          labelledBy={labelledBy}
        />
      )}
    </div>
  );
}
