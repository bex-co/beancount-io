import "./english";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { TrendingUp } from "lucide-react";
import { useState } from "react";
import { ReactECharts } from "@/common/components/react-echarts";
import { defaultSplitLine } from "@/common/components/react-echarts/utils";
import type { EChartsOption, TooltipComponentOption } from "echarts";
import { useParams } from "@tanstack/react-router";
import { useQuery } from "@apollo/client/react";
import { GetLedgerCommoditiesDocument } from "@/graphql/definitions";
import type { CommodityPairWithPrices } from "@/graphql/definitions";
import { CHART_PALETTE, opacity } from "@/common/lib/chart/color";
import { formatDateISO } from "@/common/lib/format/format-date-iso";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import {
  calendarTimeAxis,
  ledgerDateToUtcMs,
} from "@/common/lib/chart/calendar-time-axis";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { CONFINED_TOOLTIP } from "@/common/lib/chart/tooltip";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import { useIsDarkTheme } from "@/common/providers/theme-provider";
import { EmptyState } from "@/common/components/empty-state";
import { QueryView } from "@/common/components/query-view";
import { useLedger } from "@/common/providers/ledger-provider";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { useFiscalYearEnd } from "@/common/hooks/use-fiscal-year-end";
import { readTimeFilter } from "@/common/lib/fava-options/time-filter";
import { Skeleton } from "@/common/components/ui/skeleton";
import { buildCommodityChartLabels } from "./build-commodity-chart-labels";
import { CommodityPriceHistory } from "./commodity-price-history";
import { commodityPairLabel } from "./commodity-pair-label";
import { ManagedPriceSources } from "./managed-price-sources";

/** Room above and below a price line, as a share of its range. */
const PRICE_AXIS_GAP = 0.1;

/** Minimum share of the padded plot occupied by the newest price's level. */
const MINIMUM_HELD_SHARE = 0.05;

/**
 * The price axis ends that must be fixed, if any. ECharts pads the line by
 * PRICE_AXIS_GAP and rounds both ends out to a whole step, so the axis reads
 * in even steps (w5/1216). Only a gap that would carry a line that stays on
 * one side of zero across it stops at zero instead, itself a whole step.
 */
function priceAxisEnds(values: readonly number[]): {
  min?: number;
  max?: number;
} {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (min > max) return {};
  const gap = (max - min || Math.abs(min)) * PRICE_AXIS_GAP;
  return {
    ...(min >= 0 && min - gap < 0 ? { min: 0 } : {}),
    ...(max <= 0 && max + gap > 0 ? { max: 0 } : {}),
  };
}

/**
 * Commodity chart component
 * Displays a line chart for a single commodity pair
 */
function CommodityChart({
  commodity,
  priceWindowEnd,
}: {
  commodity: CommodityPairWithPrices;
  priceWindowEnd: number | null;
}) {
  const { language } = useTranslations().i18n;
  const isDark = useIsDarkTheme();
  const { chartData, formatTooltip, formatAxisTick } =
    buildCommodityChartLabels(
      commodity.prices,
      commodity,
      (date: string) => formatDateISO(date) ?? date,
      language,
    );

  const timeAxis = calendarTimeAxis();
  let firstPriceIndex = -1;
  let lastPriceIndex = -1;
  chartData.forEach(([date, value], index) => {
    if (!Number.isFinite(date) || !Number.isFinite(value)) return;
    if (firstPriceIndex === -1) firstPriceIndex = index;
    lastPriceIndex = index;
  });
  const firstPrice = chartData[firstPriceIndex];
  const lastPrice = chartData[lastPriceIndex];
  const today = ledgerDateToUtcMs(todayIsoDate());
  let heldUntil: number | undefined;
  if (firstPrice && lastPrice && today !== null) {
    const spanDays = (lastPrice[0] - firstPrice[0]) / timeAxis.minInterval;
    const paddingDays = Math.max(
      1,
      Math.ceil((spanDays * MINIMUM_HELD_SHARE) / (1 - MINIMUM_HELD_SHARE)),
    );
    const paddedEnd = lastPrice[0] + paddingDays * timeAxis.minInterval;
    if (priceWindowEnd !== null && priceWindowEnd < today) {
      heldUntil = Math.max(priceWindowEnd, paddedEnd);
    } else {
      heldUntil = today > lastPrice[0] ? today : paddedEnd;
    }
  }
  const shownPrices =
    lastPrice && heldUntil !== undefined
      ? [
          ...chartData.slice(0, lastPriceIndex + 1),
          { value: [heldUntil, lastPrice[1]], symbol: "none" },
        ]
      : chartData;

  const tooltip: TooltipComponentOption = {
    ...CONFINED_TOOLTIP,
    trigger: "axis" as const,
    formatter: function (params) {
      const data = Array.isArray(params) ? params[0] : params;
      // The held segment keeps the newest quote's source date and decimal.
      return data
        ? formatTooltip(Math.min(data.dataIndex, lastPriceIndex))
        : "";
    },
  };

  // The resolved theme's brand color, so a theme switch redraws the line and
  // its fill in the new one (w5/1299).
  const primaryColor = CHART_PALETTE[isDark ? "dark" : "light"][0];
  // Keep the marker on the date of a lone recorded price.
  const singlePoint =
    firstPriceIndex >= 0 && firstPriceIndex === lastPriceIndex;

  const option: EChartsOption = {
    // Ledger dates are plotted as UTC days (calendarTimeAxis).
    useUTC: true,
    tooltip,
    xAxis: {
      ...timeAxis,
      axisLabel: {
        // The ledger's own date form, in any language.
        formatter: { year: "{yyyy}", month: "{yyyy}-{MM}", day: "{MM}-{dd}" },
        hideOverlap: true,
      },
      axisPointer: {
        snap: true,
        label: {
          formatter: ({ value }) =>
            timeAxis.axisPointer.label.formatter({
              value: value === heldUntil ? lastPrice?.[0] : value,
            }),
        },
      },
    },
    yAxis: {
      type: "value" as const,
      axisLabel: {
        formatter: function (value: number) {
          return formatAxisTick(value);
        },
      },
      // A fixed min/max at 80% and 110% of the prices became two extra
      // labels at odd values beside the round ticks (w5/1216).
      scale: true,
      boundaryGap: [`${PRICE_AXIS_GAP * 100}%`, `${PRICE_AXIS_GAP * 100}%`],
      ...priceAxisEnds(chartData.map(([, value]) => value)),
      splitLine: defaultSplitLine,
    },
    series: [
      {
        name: `${commodity.base}/${commodity.quote}`,
        type: "line" as const,
        data: shownPrices,
        showSymbol: singlePoint,
        ...(singlePoint ? { symbol: "circle" as const, symbolSize: 8 } : {}),
        // A price holds from its date until the next one.
        step: "end",
        lineStyle: {
          width: 2,
        },
        itemStyle: {
          color: primaryColor,
        },
        areaStyle: {
          color: {
            type: "linear" as const,
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              {
                offset: 0,
                color: opacity(primaryColor, 0.3),
              },
              {
                offset: 1,
                color: opacity(primaryColor, 0.05),
              },
            ],
          },
        },
      },
    ],
    grid: {
      top: "10px",
      left: "0%",
      right: "0%",
      bottom: "5px",
      containLabel: true,
    },
  };

  return (
    <div className="h-[250px] min-w-0">
      <ReactECharts option={option} style={{ height: "100%" }} />
    </div>
  );
}

/**
 * Commodities page component
 * This page shows commodity information and prices
 */
/** A pair's identity on this page; the same pair keeps its disclosure. */
function pairKey(commodity: CommodityPairWithPrices) {
  return `${commodity.base}/${commodity.quote}`;
}

export default function LedgerCommoditiesPage() {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/commodities",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const { ledgerName: ledgerDisplayName } = useLedger();
  const { canWrite } = useLedgerPermission();
  // The header's Time field: prices narrow by date only (w3-routine/m69).
  const { time } = useLedgerSearchParams().searchParams;
  const fiscalYearEnd = useFiscalYearEnd();
  const endDate = time
    ? readTimeFilter(time, fiscalYearEnd)?.endDate
    : undefined;
  const priceWindowEnd = endDate ? ledgerDateToUtcMs(endDate) : null;
  // One set of variables for this read and the managed-price reload, so the
  // reload refreshes the cache entry the charts show.
  const chartVariables = { ledgerId, time };
  const {
    data,
    loading: isLoading,
    error,
    refetch,
  } = useQuery(GetLedgerCommoditiesDocument, {
    variables: chartVariables,
    skip: !ledgerId,
  });

  const commodities = data?.getLedgerCommodities;
  // Opened price histories, per ledger and pair. Held here because an error
  // view can take the cards' place until a read succeeds (w4/1097).
  const [openHistories, setOpenHistories] = useState<{
    ledgerId: string;
    pairs: ReadonlySet<string>;
  }>({ ledgerId, pairs: new Set() });
  const openPairs =
    openHistories.ledgerId === ledgerId
      ? openHistories.pairs
      : new Set<string>();
  const setHistoryOpen = (pair: string, open: boolean) =>
    setOpenHistories((previous) => {
      const pairs = new Set(
        previous.ledgerId === ledgerId ? previous.pairs : undefined,
      );
      if (open) pairs.add(pair);
      else pairs.delete(pair);
      return { ledgerId, pairs };
    });

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("page.commodities.commodities")}
        description={t("common.pageDescription.commodities", {
          ledgerName: ledgerDisplayName ?? ledgerName,
        })}
      />
      <ManagedPriceSources
        ledgerId={ledgerId}
        chartVariables={chartVariables}
        canWrite={canWrite}
      />
      <QueryView
        loading={isLoading}
        error={error}
        onRetry={refetch}
        data={commodities}
        loadingSlot={
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {Array.from({ length: 2 }).map((_, i) => (
              <Card key={i} className="min-w-0">
                <CardHeader>
                  <Skeleton className="h-5 w-32" />
                  <Skeleton className="h-4 w-48" />
                </CardHeader>
                <CardContent>
                  <Skeleton className="h-[250px] w-full" />
                </CardContent>
              </Card>
            ))}
          </div>
        }
        errorMessage={(failure) =>
          getErrorMessageKey(failure) === "common.errors.internal"
            ? t("page.commodities.failedToLoadCommodities")
            : undefined
        }
        isEmpty={(c) => c.length === 0}
        emptySlot={
          <EmptyState
            iconName="Coins"
            title={t("page.commodities.noCommoditiesFound")}
            // A window without prices says nothing about the ledger as a
            // whole, so it must not claim the ledger records none.
            description={
              time
                ? t("page.commodities.noPricesInPeriod")
                : t("page.commodities.noCommoditiesFoundDescription")
            }
          />
        }
      >
        {(c) => (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {c.map((commodity, index) => (
              <Card
                key={`${commodity.base}-${commodity.quote}-${index}`}
                className="min-w-0"
              >
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <TrendingUp className="h-4 w-4" />
                    <span translate="no">{commodityPairLabel(commodity)}</span>
                  </CardTitle>
                  <CardDescription>
                    {t("page.commodities.priceHistoryDataPoints", {
                      count: commodity.prices.length,
                    })}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <CommodityChart
                    commodity={commodity}
                    priceWindowEnd={priceWindowEnd}
                  />
                  <CommodityPriceHistory
                    commodity={commodity}
                    open={openPairs.has(pairKey(commodity))}
                    onOpenChange={(open) =>
                      setHistoryOpen(pairKey(commodity), open)
                    }
                  />
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </QueryView>

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.holdings"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/holdings`,
          },
          {
            label: t("common.relatedLinks.statistics"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/statistics`,
          },
          {
            label: t("common.relatedLinks.overview"),
            to: `/ledger/${ledgerOwner}/${ledgerName}`,
          },
        ]}
      />
    </LedgerPage>
  );
}
