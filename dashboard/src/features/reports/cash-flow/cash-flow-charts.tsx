import { useMemo } from "react";
import { useFiscalYearEnd } from "@/common/hooks/use-fiscal-year-end";
import { useIsDarkTheme } from "@/common/providers/theme-provider";
import type {
  EChartsOption,
  BarSeriesOption,
  TooltipComponentFormatterCallback,
  TooltipComponentFormatterCallbackParams,
  TooltipComponentOption,
} from "echarts";
import { sortUsdFirst } from "@/common/lib/utils/sort";
import { getChartColors } from "@/common/lib/chart/color";
import { formatDateAxis } from "@/common/lib/chart/chart";
import { escapeTooltipText } from "@/common/lib/chart/tooltip";
import { useTranslations } from "@/common/hooks/use-translations";
import type { ChartInterval } from "@/common/types/chart";
import type { ChartPeriodSeries } from "../components/chart-period-table";
import type { LegendSelectionProps } from "../lib/legend-selection";
import { ReportChartFrame } from "../components/report-chart-frame";
import { useSignedPeriodAmountText } from "../components/use-period-amount";
import {
  createEmptyStatementChart,
  createStatementChartOption,
} from "../components/report-chart-option";
import { CASH_FLOW_ACTIVITIES, type CashFlowIntervalPoint } from "./lib/model";

interface CashFlowChartProps extends LegendSelectionProps {
  data: CashFlowIntervalPoint[];
  interval?: ChartInterval;
  primarySeries?: string;
  /** The chart's heading; names its keyboard- and reader-readable period data. */
  labelledBy?: string;
}

/**
 * Exact decimal strings stay exact inside the statement model; charts plot
 * floats, so convert only at the chart boundary like the sibling charts do.
 */
function toChartNumber(value: string): number {
  const numericValue = parseFloat(value);
  return isNaN(numericValue) ? 0 : numericValue;
}

/**
 * Net Cash Flow chart component
 * Displays the per-interval net change in cash & equivalents as a bar chart
 * with one series per currency.
 */
export function NetCashFlowChart({
  data,
  interval,
  primarySeries = "USD",
  labelledBy,
  legendSelection,
  onLegendSelectionChange,
}: CashFlowChartProps) {
  const formatTooltipAmount = useSignedPeriodAmountText();
  const fiscalYearEnd = useFiscalYearEnd();
  const { language } = useTranslations().i18n;
  const isDark = useIsDarkTheme();
  const built = useMemo((): {
    chartOption: EChartsOption;
    periodSeries: ChartPeriodSeries[];
    units: string[];
  } => {
    if (!data || data.length === 0) {
      return createEmptyStatementChart();
    }

    const currencies = new Set<string>();
    data.forEach((point) => {
      Object.keys(point.net).forEach((currency) => currencies.add(currency));
    });
    const currencyList = sortUsdFirst(Array.from(currencies), primarySeries);

    // The model's exact decimals, with the chart's plotted zero (w4/996).
    const periodSeries = currencyList.map((unit) => ({
      unit,
      values: data.map((point) => point.net[unit] ?? "0"),
    }));
    const seriesData: BarSeriesOption[] = periodSeries.map(
      ({ unit, values }) => ({
        name: unit,
        type: "bar",
        data: values.map(toChartNumber),
        emphasis: {
          focus: "series",
        },
      }),
    );

    const dates = data.map((point) => point.date);

    const tooltip: TooltipComponentOption = {
      trigger: "axis",
      axisPointer: {
        type: "shadow",
      },
      formatter: ((params: TooltipComponentFormatterCallbackParams) => {
        if (!Array.isArray(params) || params.length === 0) return "";
        let result = `<div><strong>${escapeTooltipText(formatDateAxis(params[0].name, interval ?? "monthly", fiscalYearEnd))}</strong></div>`;
        params.forEach((param) => {
          const series = periodSeries[param.seriesIndex ?? -1];
          const amount = series?.values[param.dataIndex];
          if (!series || amount === undefined) return;
          const formattedValue = formatTooltipAmount(amount, series.unit);
          result += `<div style="color: ${param.color}">
              <span style="display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;background-color:${param.color};"></span>
              ${escapeTooltipText(series.unit)}: <span style="color: ${param.color}; font-weight: bold;">${escapeTooltipText(formattedValue)}</span>
            </div>`;
        });
        return result;
      }) as TooltipComponentFormatterCallback<TooltipComponentFormatterCallbackParams>,
    };

    return {
      units: currencyList,
      periodSeries,
      chartOption: createStatementChartOption({
        dates,
        language,
        interval,
        fiscalYearEnd,
        tooltip,
        legendData: currencyList,
        series: seriesData,
        isDark,
      }),
    };
  }, [
    data,
    interval,
    fiscalYearEnd,
    language,
    primarySeries,
    formatTooltipAmount,
    isDark,
  ]);

  return (
    <ReportChartFrame
      data={data}
      interval={interval ?? "monthly"}
      fiscalYearEnd={fiscalYearEnd}
      chartOption={built.chartOption}
      units={built.units}
      primarySeries={primarySeries}
      periodSeries={built.periodSeries}
      labelledBy={labelledBy}
      legendSelection={legendSelection}
      onLegendSelectionChange={onLegendSelectionChange}
    />
  );
}

/**
 * Activity Breakdown chart component
 * Stacked bars per interval: one segment per activity (operating/investing/
 * financing), one stack group per currency so currencies appear side-by-side.
 */
export function ActivityBreakdownChart({
  data,
  interval,
  primarySeries = "USD",
  labelledBy,
  legendSelection,
  onLegendSelectionChange,
}: CashFlowChartProps) {
  const formatTooltipAmount = useSignedPeriodAmountText();
  const fiscalYearEnd = useFiscalYearEnd();
  const { t, i18n } = useTranslations();
  const { language } = i18n;
  const isDark = useIsDarkTheme();
  // The labels, not `t`, feed the option: `t` is new on every render, and an
  // option rebuilt on every render never settles its legend choice (w4/1024).
  const operating = t("page.cashFlow.operating");
  const investing = t("page.cashFlow.investing");
  const financing = t("page.cashFlow.financing");
  const built = useMemo((): {
    chartOption: EChartsOption;
    periodSeries: ChartPeriodSeries[];
    units: string[];
  } => {
    if (!data || data.length === 0) {
      return createEmptyStatementChart();
    }

    const activityLabels = [operating, investing, financing];

    const currencies = new Set<string>();
    data.forEach((point) => {
      CASH_FLOW_ACTIVITIES.forEach((activity) => {
        Object.keys(point.activities[activity]).forEach((currency) =>
          currencies.add(currency),
        );
      });
    });
    const currencyList = sortUsdFirst(Array.from(currencies), primarySeries);

    // Series name = currency so the legend toggles whole currencies; the
    // stack key is the currency so activities accumulate within each group.
    const chartColors = getChartColors(isDark);
    const seriesData: BarSeriesOption[] = [];
    const periodSeries: ChartPeriodSeries[] = [];
    currencyList.forEach((currency) => {
      CASH_FLOW_ACTIVITIES.forEach((activity, activityIndex) => {
        const values = data.map(
          (point) => point.activities[activity][currency] ?? "0",
        );
        periodSeries.push({
          unit: currency,
          account: activityLabels[activityIndex],
          values,
        });
        seriesData.push({
          name: currency,
          type: "bar",
          data: values.map(toChartNumber),
          stack: currency,
          itemStyle: {
            color: chartColors[activityIndex % chartColors.length],
          },
          emphasis: {
            focus: "series",
          },
        });
      });
    });

    const dates = data.map((point) => point.date);

    const tooltip: TooltipComponentOption = {
      trigger: "item",
      borderColor: "transparent",
      formatter: ((params: TooltipComponentFormatterCallbackParams) => {
        // When trigger is 'item', params is a single object, not an array
        if (Array.isArray(params)) {
          return "";
        }

        const series = periodSeries[params.seriesIndex ?? -1];
        const amount = series?.values[params.dataIndex];
        if (!series || amount === undefined) return "";
        const formattedValue = formatTooltipAmount(amount, series.unit);

        return `<div>
          <div><strong>${escapeTooltipText(formatDateAxis(params.name, interval ?? "monthly", fiscalYearEnd))}</strong></div>
          <div>${escapeTooltipText(series.account)}</div>
          <div>${escapeTooltipText(`${formattedValue} ${series.unit}`)}</div>
        </div>`;
      }) as TooltipComponentFormatterCallback<TooltipComponentFormatterCallbackParams>,
    };

    return {
      units: currencyList,
      periodSeries,
      chartOption: createStatementChartOption({
        dates,
        language,
        interval,
        fiscalYearEnd,
        tooltip,
        legendData: currencyList,
        series: seriesData,
        isDark,
      }),
    };
  }, [
    data,
    interval,
    fiscalYearEnd,
    language,
    primarySeries,
    formatTooltipAmount,
    operating,
    investing,
    financing,
    isDark,
  ]);

  return (
    <ReportChartFrame
      data={data}
      interval={interval ?? "monthly"}
      fiscalYearEnd={fiscalYearEnd}
      chartOption={built.chartOption}
      units={built.units}
      primarySeries={primarySeries}
      periodSeries={built.periodSeries}
      labelledBy={labelledBy}
      legendSelection={legendSelection}
      onLegendSelectionChange={onLegendSelectionChange}
    />
  );
}
