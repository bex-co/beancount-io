import { useMemo } from "react";
import { useFormatLedgerNumber } from "@/common/hooks/use-format-ledger-number";
import { useFiscalYearEnd } from "@/common/hooks/use-fiscal-year-end";
import { useIsDarkTheme } from "@/common/providers/theme-provider";
import { useTranslations } from "@/common/hooks/use-translations";
import { isPositiveDecimalNumber } from "@/common/lib/beancount/decimal-number";
import type {
  EChartsOption,
  BarSeriesOption,
  TooltipComponentFormatterCallback,
  TooltipComponentFormatterCallbackParams,
  TooltipComponentOption,
} from "echarts";
import { sortUsdFirst } from "@/common/lib/utils/sort";
import type { ChartPeriodSeries } from "../../components/chart-period-table";
import { ReportChartFrame } from "../../components/report-chart-frame";
import { usePeriodAmount } from "../../components/use-period-amount";
import {
  createEmptyStatementChart,
  createStatementChartOption,
} from "../../components/report-chart-option";
import { type BaseChartProps, periodBalanceText } from "./utils";
import { formatDateAxis } from "@/common/lib/chart/chart";
import { escapeTooltipText } from "@/common/lib/chart/tooltip";
/**
 * Single Date Balance Chart component
 * Displays data as a bar chart with multiple commodities shown separately
 */
export function SingleDateBalanceChart({
  data,
  interval,
  primarySeries = "USD",
  inverted,
  showMissingAsDash,
  labelledBy,
  legendSelection,
  onLegendSelectionChange,
}: BaseChartProps) {
  const formatNum = useFormatLedgerNumber();
  const periodAmount = usePeriodAmount();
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

    // Extract all unique commodities from the data
    const commodities = new Set<string>();
    data.forEach((item) => {
      Object.keys(item.balance).forEach((commodity) => {
        commodities.add(commodity);
      });
    });

    const commodityList = sortUsdFirst(Array.from(commodities), primarySeries);

    // Prepare data for each commodity
    const seriesData = commodityList.map((commodity) => {
      const values = data.map((item) => {
        const balance = item.balance[commodity];
        if (balance === null || balance === undefined) {
          return 0;
        }
        // Convert to number, handling both string and number types
        const numericValue =
          typeof balance === "string" ? parseFloat(balance) : Number(balance);
        return isNaN(numericValue)
          ? 0
          : inverted
            ? -numericValue
            : numericValue;
      });

      return {
        name: commodity,
        type: "bar",
        data: values,
        emphasis: {
          focus: "series",
        },
      } satisfies BarSeriesOption;
    });

    // Prepare x-axis data (dates)
    const dates = data.map((item) => item.date);

    const balancesByDate = new Map(
      data.map(({ date, balance }) => [date, balance]),
    );

    const tooltip: TooltipComponentOption = {
      trigger: "axis",
      axisPointer: {
        type: "shadow",
      },
      formatter: ((params: TooltipComponentFormatterCallbackParams) => {
        if (!Array.isArray(params) || params.length === 0) return "";
        let result = `<div><strong>${escapeTooltipText(formatDateAxis(params[0].name, interval ?? "monthly", fiscalYearEnd))}</strong></div>`;
        params.forEach((param) => {
          const unit = param.seriesName;
          if (!unit) return;
          const balance = balancesByDate.get(param.name)?.[unit];
          const amount = String(
            periodAmount(periodBalanceText(balance, inverted), unit),
          );
          const sign = isPositiveDecimalNumber(amount) ? "+" : "";
          const formattedValue =
            showMissingAsDash && balance == null
              ? "—"
              : `${sign}${formatNum(amount)}`;

          result += `<div style="color: ${param.color}">
              <span style="display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;background-color:${param.color};"></span>
              ${escapeTooltipText(unit)}: <span style="color: ${param.color}; font-weight: bold;">${escapeTooltipText(formattedValue)}</span>
            </div>`;
        });
        return result;
      }) as TooltipComponentFormatterCallback<TooltipComponentFormatterCallbackParams>,
    };

    return {
      units: commodityList,
      periodSeries: commodityList.map((unit) => ({
        unit,
        values: data.map((item) =>
          periodBalanceText(item.balance[unit], inverted),
        ),
      })),
      chartOption: createStatementChartOption({
        dates,
        language,
        interval,
        fiscalYearEnd,
        tooltip,
        legendData: commodityList,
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
      units={built.units}
      primarySeries={primarySeries}
      periodSeries={built.periodSeries}
      labelledBy={labelledBy}
      legendSelection={legendSelection}
      onLegendSelectionChange={onLegendSelectionChange}
    />
  );
}
