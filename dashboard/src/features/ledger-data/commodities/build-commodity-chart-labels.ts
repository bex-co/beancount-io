import { ledgerDateToUtcMs } from "@/common/lib/chart/calendar-time-axis";
import { escapeTooltipText } from "@/common/lib/chart/tooltip";
import {
  localizeNumberText,
  smallValueAxisScale,
} from "@/common/lib/chart/chart";
import {
  formatCommodityAxisTick,
  formatCommodityPriceLabel,
} from "./format-commodity-price";
import type { CommodityPairWithPrices } from "@/graphql/definitions";
import { commodityPairLabel } from "./commodity-pair-label";

export type CommodityPricePoint = {
  date: string;
  value: string;
};

/**
 * Shared chart label plumbing for CommodityChart tooltips and y-axis ticks.
 * Formats source decimals for display while plotting with numbers. Both
 * labels take the reader's numerals: `GLD/USD: 221,08` over a `300,00` tick in
 * German, which read 221.08 and 300.00 (w5/1257).
 */
export function buildCommodityChartLabels(
  prices: CommodityPricePoint[],
  pair: Pick<CommodityPairWithPrices, "base" | "quote">,
  formatDate: (date: string) => string,
  language: string,
) {
  const numericPrices = prices.map((point) => parseFloat(point.value));
  // ECharts rounds nice ticks to 20 fractional places, so a series around
  // 1e-24 gets an out-of-range 0 tick. Plot such series scaled up by a power
  // of ten and label ticks in true source units instead (w4/1067).
  const maxAbs = Math.max(
    0,
    ...numericPrices.filter((value) => Number.isFinite(value)).map(Math.abs),
  );
  const scale = smallValueAxisScale(maxAbs);
  // Each price at its date's UTC midnight, for a time axis that spaces the
  // points by the days between them (w5/1216).
  const chartData = prices.map(
    (point) =>
      [
        ledgerDateToUtcMs(point.date) ?? NaN,
        parseFloat(point.value) * scale,
      ] as [number, number],
  );

  /** The tooltip for the price at `index`: its own date and source decimal. */
  const formatTooltip = (index: number): string => {
    const point = prices[index];
    if (point === undefined) return "";
    const price = localizeNumberText(
      formatCommodityPriceLabel(point.value, pair.quote),
      language,
    );
    return `${escapeTooltipText(formatDate(point.date))}<br/>${escapeTooltipText(`${commodityPairLabel(pair)}: ${price}`)}`;
  };

  const formatAxisTick = (value: number): string =>
    localizeNumberText(
      formatCommodityAxisTick(value / scale, numericPrices),
      language,
    );

  return { chartData, numericPrices, formatTooltip, formatAxisTick };
}
