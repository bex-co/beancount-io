import type { DateBalanceChartProps } from "./utils";
import { StackDateBalanceChart } from "./stack-date-balance-chart";
import { SingleDateBalanceChart } from "./single-date-balance-chart";

/**
 * Net Profit Chart component
 * Displays net profit data as a bar chart with multiple commodities
 */
export function DateBalanceChart({
  chartMode = "single",
  ...props
}: DateBalanceChartProps) {
  const Chart =
    chartMode === "stacked" ? StackDateBalanceChart : SingleDateBalanceChart;
  return <Chart {...props} />;
}
