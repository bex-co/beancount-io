import { useMemo } from "react";
import { useFiscalYearEnd } from "@/common/hooks/use-fiscal-year-end";
import { useIsDarkTheme } from "@/common/providers/theme-provider";
import { useTranslations } from "@/common/hooks/use-translations";
import type {
  EChartsOption,
  BarSeriesOption,
  TooltipComponentFormatterCallback,
  TooltipComponentFormatterCallbackParams,
  TooltipComponentOption,
} from "echarts";
import { getChartColors } from "@/common/lib/chart/color";
import { formatDateAxis } from "@/common/lib/chart/chart";
import { escapeTooltipText } from "@/common/lib/chart/tooltip";
import { parseDecimalNumber } from "@/common/lib/beancount/decimal-number";
import type { ChartPeriodSeries } from "../../components/chart-period-table";
import { ReportChartFrame } from "../../components/report-chart-frame";
import { useSignedPeriodAmountText } from "../../components/use-period-amount";
import {
  createEmptyStatementChart,
  createStatementChartOption,
} from "../../components/report-chart-option";
import { type BaseChartProps, periodBalanceText } from "./utils";

/**
 * Stacked Date Balance Chart component
 * Displays data as stacked bar chart by accounts, with one bar cluster per currency.
 * Each currency forms its own stack group (stack: "USD", stack: "VACHR", etc.)
 * so different currencies appear side-by-side while accounts accumulate within each group.
 */
export function StackDateBalanceChart({
  data,
  interval,
  primarySeries = "USD",
  inverted,
  labelledBy,
  legendSelection,
  onLegendSelectionChange,
}: BaseChartProps) {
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

    // Extract all unique currencies and accounts from accountBalances
    const currencies = new Set<string>();
    const accounts = new Set<string>();
    data.forEach((item) => {
      if (item.accountBalances) {
        Object.entries(item.accountBalances).forEach(([account, balances]) => {
          accounts.add(account);
          if (balances && typeof balances === "object") {
            Object.keys(balances as Record<string, unknown>).forEach((c) =>
              currencies.add(c),
            );
          }
        });
      }
    });

    // Sort currencies with primarySeries first, then alphabetically
    const currencyList = Array.from(currencies).sort((a, b) =>
      a === primarySeries ? -1 : b === primarySeries ? 1 : a.localeCompare(b),
    );
    const accountList = Array.from(accounts).sort();

    // Create one series per (currency, account) pair.
    // Series name = currency so the legend shows currencies and toggling a currency
    // hides/shows all its account segments at once.
    // The stack key is the currency name, grouping bars by currency.
    const chartColors = getChartColors(isDark);
    const seriesData: BarSeriesOption[] = [];
    const periodSeries: ChartPeriodSeries[] = [];
    currencyList.forEach((currency) => {
      accountList.forEach((account, accountIndex) => {
        const balances = data.map((item) => {
          const accountBalance = item.accountBalances?.[account] as
            | Record<string, unknown>
            | undefined;
          return accountBalance?.[currency];
        });
        const values = balances.map((balance) => {
          if (balance === null || balance === undefined) {
            return 0;
          }
          const numericValue =
            typeof balance === "string" ? parseFloat(balance) : Number(balance);
          return isNaN(numericValue)
            ? 0
            : inverted
              ? -numericValue
              : numericValue;
        });

        periodSeries.push({
          unit: currency,
          account,
          values: balances.map((balance) =>
            periodBalanceText(balance, inverted),
          ),
        });
        seriesData.push({
          name: currency,
          type: "bar",
          data: values,
          stack: currency,
          itemStyle: {
            color: chartColors[accountIndex % chartColors.length],
          },
          emphasis: {
            focus: "series",
          },
        });
      });
    });

    // Prepare x-axis data (dates)
    const dates = data.map((item) => item.date);

    const tooltip: TooltipComponentOption = {
      trigger: "item",
      borderColor: "transparent",
      formatter: ((params: TooltipComponentFormatterCallbackParams) => {
        // When trigger is 'item', params is a single object, not an array
        if (Array.isArray(params)) {
          return "";
        }

        const { value, seriesIndex, dataIndex, seriesName } = params;
        const scalar =
          typeof value === "number" || typeof value === "string"
            ? parseDecimalNumber(String(value))
            : null;
        if (scalar === null) return "";

        // If ECharts supplies no usable series index, keep the scalar
        // readout without assigning it to an account.
        const series =
          typeof seriesIndex === "number"
            ? periodSeries[seriesIndex]
            : undefined;
        const unit = series?.unit ?? seriesName ?? "";
        const amount = series?.values[dataIndex] ?? scalar;
        const formattedValue = formatTooltipAmount(amount, unit);

        return `<div>
          <div><strong>${escapeTooltipText(formatDateAxis(params.name, interval ?? "monthly", fiscalYearEnd))}</strong></div>
          <div>${escapeTooltipText(series?.account)}</div>
          <div>${escapeTooltipText(`${formattedValue} ${unit}`)}</div>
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
    inverted,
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
