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
import { yAxisTickFormatter, formatDateAxis } from "@/common/lib/chart/chart";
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

    const series = commodities.map((commodity) => ({
      name: commodity,
      type: "line" as const,
      data: data.map((item) => {
        const value = parseFloat((item.balance[commodity] as string) || "0");
        return [item.date, inverted ? -value : value] as [string, number];
      }),
      step: "end" as const,
      symbol: "circle",
      symbolSize: 6,
      lineStyle: {
        width: 2,
      },
    }));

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
                    (param.value[1] as number);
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
          axisLabel: { formatter: yAxisTickFormatter(language) },
          axisPointer: {
            snap: true,
          },
          min: ({ min }) => (min > 0 ? min * 0.8 : min * 1.1),
          max: ({ max }) => (max > 0 ? max * 1.1 : max * 0.9),
        },
        series,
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
