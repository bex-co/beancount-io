import { useMemo } from "react";
import { useFormatLedgerNumber } from "@/common/hooks/use-format-ledger-number";
import { useFiscalYearEnd } from "@/common/hooks/use-fiscal-year-end";
import { useIsDarkTheme } from "@/common/providers/theme-provider";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  negateDecimalNumber,
  parseDecimalNumber,
} from "@/common/lib/beancount/decimal-number";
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
import { formatDateAxis, smallValueAxisScale } from "@/common/lib/chart/chart";
import { yAxisTickFormatter } from "@/common/lib/chart/y-axis-tick-formatter";
import {
  CONFINED_TOOLTIP,
  escapeTooltipText,
} from "@/common/lib/chart/tooltip";
import type { ChartPeriodSeries } from "../components/chart-period-table";
import { ReportChartFrame } from "../components/report-chart-frame";
import { usePeriodAmount } from "../components/use-period-amount";
import type { LegendSelectionProps } from "../lib/legend-selection";

interface LineChartProps extends LegendSelectionProps {
  data: Pick<DateAndBalance, "date" | "balance">[];
  className?: string;
  interval?: ChartInterval;
  primarySeries?: string;
  inverted?: boolean;
  showMissingAsDash?: boolean;
  labelledBy?: string;
}

const AXIS_GAP = 0.1;
// ECharts accepts null for an automatic bound. Its callback type omits null.
const AUTO_AXIS_BOUND = null as unknown as number;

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
  showMissingAsDash,
  labelledBy,
  legendSelection,
  onLegendSelectionChange,
}: LineChartProps) {
  const formatNum = useFormatLedgerNumber();
  const periodAmount = usePeriodAmount();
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

    let smallestSeriesMagnitude = Infinity;
    const series = commodities.map((commodity) => {
      let magnitude = 0;
      const points = data.map((item) => {
        const amount = parseFloat((item.balance[commodity] as string) || "0");
        const value = inverted ? -amount : amount;
        if (Number.isFinite(value)) {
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
    // Prepare x-axis data (dates)
    const dates = data.map((item) => item.date);

    // The plotted points are doubles, which cannot hold every ledger quantity
    // (9007199254740993.125 becomes …994; a 24-place fraction rounds away).
    // The table and tooltip read the ledger's own decimal instead, inverted
    // exactly when the chart inverts, with the plotted zero for a gap
    // (w4/1001).
    const exactOf = (balance: unknown) => {
      const exact = parseDecimalNumber(String(balance ?? "0")) ?? "0";
      return inverted ? negateDecimalNumber(exact) : exact;
    };
    const balancesByDate = new Map(
      data.map(({ date, balance }) => [date, balance]),
    );

    return {
      commodities,
      periodSeries: commodities.map((commodity) => ({
        unit: commodity,
        values: data.map((item) => exactOf(item.balance[commodity])),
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
            if (!Array.isArray(params) || params.length === 0) return "";
            const date = formatDateAxis(
              params[0].name,
              interval ?? "monthly",
              fiscalYearEnd,
            );
            let tooltip = `<div style="font-weight: bold; margin-bottom: 8px;">${escapeTooltipText(date)}</div>`;
            params.forEach((param) => {
              const unit = param.seriesName;
              if (!unit) return;
              const balance = balancesByDate.get(param.name)?.[unit];
              const amount =
                showMissingAsDash && balance == null
                  ? "—"
                  : formatNum(periodAmount(exactOf(balance), unit));
              tooltip += `<div style="margin: 4px 0;">
                  <span style="display: inline-block; width: 10px; height: 10px; background-color: ${param.color || "#000"}; margin-right: 8px; border-radius: 50%;"></span>
                  ${escapeTooltipText(`${unit}: ${amount}`)}
                </div>`;
            });
            return tooltip;
          }) as TooltipComponentFormatterCallback<TooltipComponentFormatterCallbackParams>,
        },
        legend: { data: commodities },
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
          // Small values are scaled to a mantissa. Keep adjacent ticks
          // distinct at the formatter's one decimal place.
          minInterval: axisScale === 1 ? undefined : 0.1,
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
          // ECharts supplies the visible extent after legend selection. Pin
          // zero where padding would cross it. A flat zero needs room on
          // both sides for its marker.
          scale: true,
          boundaryGap: [`${AXIS_GAP * 100}%`, `${AXIS_GAP * 100}%`],
          min: ({ min, max }) => {
            if (min === 0 && max === 0) return -1;
            return min >= 0 && min < (max - min) * AXIS_GAP
              ? 0
              : AUTO_AXIS_BOUND;
          },
          max: ({ min, max }) => {
            if (min === 0 && max === 0) return 1;
            return max <= 0 && -max < (max - min) * AXIS_GAP
              ? 0
              : AUTO_AXIS_BOUND;
          },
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
    showMissingAsDash,
    formatNum,
    periodAmount,
    isDark,
  ]);

  return (
    <ReportChartFrame
      data={data}
      interval={interval ?? "monthly"}
      fiscalYearEnd={fiscalYearEnd}
      chartOption={built.chartOption}
      units={built.commodities}
      primarySeries={primarySeries}
      periodSeries={built.periodSeries}
      className={className}
      labelledBy={labelledBy}
      legendSelection={legendSelection}
      onLegendSelectionChange={onLegendSelectionChange}
    />
  );
}
