import { CardLoadFailure } from "@/components/card-load-failure";
import { useCallback, useState } from "react";
import { useRouter } from "expo-router";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { FadeInView } from "@/components/crossfade";
import { PressableScale } from "@/components/pressable-scale";
import { useTranslations } from "@/common/hooks/use-translations";
import { LoadingTile } from "@/components/loading-tile";
import { DashboardCard, SegmentedPages, TimeRangePills } from "@/components";
import { InteractiveLineChartD3 } from "@/common/d3/interactive-line-chart";
import { fontSizes, fontWeights, space, useTheme } from "@/common/theme";
import { directionalIcon } from "@/common/rtl";
import {
  RANGE_LABEL_KEYS,
  rangePillText,
  type DateBalancePoint,
  SeriesPoint,
  TimeRange,
  TIME_RANGES,
  balanceSeriesBaseline,
  filterBalanceSeriesByRange,
  seriesToChartArray,
} from "@/common/series-util";
import { selectEarlierOmissions } from "../selectors/select-earlier-omissions";
import { chartPageHeight } from "./chart-page-height";
import { chartCaptionStyles } from "@/components/chart-caption";
import { useGuest } from "@/common/guest/guest-context";

/** The card's three pages, each named by its tab's translation key. */
export type ChartKey = "netWorth" | "assets" | "liabilities";

const CHART_HEIGHT = 170;
// PagerView needs a bounded height, and every page is the same shape: the
// chart's header (value + change, and Net Worth's cost basis) plus the plot.
// The status line sits above the pager, not in it (see `header` below). This is
// the floor and the pre-measurement default — the header is text-driven, so
// the live height comes from `chartPageHeight` once a page reports its
// header's layout.
const PAGE_HEIGHT = 240;
/** Height the range pills add below the pager — the skeleton covers it too. */
const PILLS_HEIGHT = 40;
/** Widths of the skeleton's tab pills — uneven, so it reads as labels. */
const TAB_TILE_WIDTHS = [88, 64, 72];

const styles = StyleSheet.create({
  skeletonTabsRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
    paddingHorizontal: 16,
  },
  skeletonTabs: {
    flex: 1,
    flexDirection: "row",
  },
  skeletonTab: {
    height: 28,
    borderRadius: 14,
    marginEnd: 8,
  },
  seeAll: {
    // Match SegmentedPages tab padding so the label shares the tab row's
    // vertical center instead of sitting a few pixels higher.
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 6,
  },
  seeAllText: {
    fontSize: fontSizes.md,
    fontWeight: fontWeights.medium,
    marginEnd: space.xxs,
  },
  // Same inset and type as the chart's own header, which it sits directly
  // above; the chevron trails the last line of a wrapped status.
  ...chartCaptionStyles,
});

type AccountChartsCardProps = {
  currency: string;
  netWorthSeries: SeriesPoint[];
  assetsSeries: SeriesPoint[];
  liabilitiesSeries: SeriesPoint[];
  /**
   * Status line above each page's figure: its basis, plus how many prices are
   * behind and how many holdings sit at cost or outside the total. Absent for
   * a page whose total values no holding.
   */
  captions: Record<ChartKey, string | undefined>;
  /** Line under a page's figure: its cost basis beside the market value. */
  footnotes: Partial<Record<ChartKey, string>>;
  /** Each page's balances, whose other currencies its earlier months name. */
  balances?: Partial<Record<ChartKey, readonly DateBalancePoint[]>>;
  /** Opens the holdings behind a page's status line. */
  onCaptionPress: (key: ChartKey) => void;
  loading: boolean;
  /** The first load failed: a failure card with Retry, not a skeleton. */
  error: boolean;
  /** May return the retry's promise: the tile then stays busy until it settles. */
  onRetry?: () => unknown;
  /**
   * Identifies the ledger on screen. Heights measured for one ledger say
   * nothing about the next one's amounts or captions.
   */
  ledgerId: string;
};

/**
 * The tallest height reported within one scope, so switching tabs never moves
 * the pager. Max, not last: the three pages carry different amounts and
 * captions and only the one showing reports, so the reserved space has to fit
 * whichever it is. A measurement only holds for what it measured, so a new
 * scope starts from nothing; the caller remounts the measured views on it so
 * they report again.
 */
function useScopedMax(
  scope: string,
): [number | null, (height: number) => void] {
  const [measured, setMeasured] = useState<{
    scope: string;
    height: number | null;
  }>(() => ({ scope, height: null }));
  const report = useCallback(
    (height: number) =>
      setMeasured((previous) =>
        previous.scope === scope &&
        previous.height !== null &&
        previous.height >= height
          ? previous
          : { scope, height },
      ),
    [scope],
  );
  return [measured.scope === scope ? measured.height : null, report];
}

/**
 * Top-of-dashboard card whose tab strip switches between three balance-sheet
 * curves — net worth, assets, liabilities — over a shared time range. Same
 * three views (and the same signed liabilities) as the web dashboard's balance
 * sheet report. Tabs rather than swipe + dots: the charts own horizontal drags
 * for scrubbing, and the tab labels say what each page is where dots could not.
 */
export function AccountChartsCard({
  currency,
  netWorthSeries,
  assetsSeries,
  liabilitiesSeries,
  captions,
  footnotes,
  balances,
  onCaptionPress,
  loading,
  error,
  onRetry,
  ledgerId,
}: AccountChartsCardProps): JSX.Element {
  const { t, locale } = useTranslations();
  const theme = useTheme().colorTheme;
  const router = useRouter();
  const guest = useGuest();
  const [range, setRange] = useState<TimeRange>("6M");
  // The status line and page header heights hold for one ledger at one text
  // size and width (w2/058), and only for what the pages say. A refresh that
  // removes or shortens every status line must give the space back without a
  // relaunch (w23-routine/378), so the caption texts scope the caption. The
  // headers are scoped on whether each page has a footnote, not on its text:
  // the cost-basis figures change with every price, and a new header scope
  // remounts the charts, which replays their entrance.
  const { width, fontScale } = useWindowDimensions();
  const scope = `${ledgerId}|${locale}|${fontScale}|${width}`;
  const captionScope = JSON.stringify([
    scope,
    captions.netWorth ?? null,
    captions.assets ?? null,
    captions.liabilities ?? null,
  ]);
  // The earlier months' line is scoped on the whole curve, not the range on
  // screen, for the same reason.
  const omissionsOf = (
    key: ChartKey,
    series: SeriesPoint[],
    shown: TimeRange,
  ) =>
    selectEarlierOmissions({
      points: balances?.[key],
      series,
      range: shown,
      currency,
      t,
      locale,
    });
  const headerScope = JSON.stringify([
    scope,
    footnotes.netWorth !== undefined,
    footnotes.assets !== undefined,
    footnotes.liabilities !== undefined,
    omissionsOf("netWorth", netWorthSeries, "ALL") !== undefined,
    omissionsOf("assets", assetsSeries, "ALL") !== undefined,
    omissionsOf("liabilities", liabilitiesSeries, "ALL") !== undefined,
  ]);
  const [captionHeight, handleCaptionLayout] = useScopedMax(captionScope);
  const [headerHeight, handleHeaderLayout] = useScopedMax(headerScope);
  const pageHeight = chartPageHeight(headerHeight, CHART_HEIGHT, PAGE_HEIGHT);

  // One door for all three pages: pinned to the tab row (not a lone header
  // above it), so it means the same thing whichever curve is showing. There
  // is no per-page destination — Accounts has no liabilities filter route.
  // Rendered here rather than in DashboardCard's header slot because the
  // affordance lives inside SegmentedPages.
  const seeAll = (
    <PressableScale
      style={styles.seeAll}
      onPress={() =>
        guest
          ? guest.navigate("accounts")
          : router.navigate({ pathname: "/accounts" })
      }
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={t("seeAllAccounts")}
    >
      <Text
        key={fontScale}
        style={[styles.seeAllText, { color: theme.primary }]}
      >
        {t("seeAll")}
      </Text>
      <Ionicons
        name={directionalIcon("chevron-forward")}
        size={16}
        color={theme.primary}
      />
    </PressableScale>
  );

  if (loading || error) {
    return (
      // Same tab-row + see-all as the loaded card: without both the card
      // grows when the data lands. Accounts is reachable whether or not this
      // card's series arrived, so the door is honest while loading.
      <DashboardCard bleed>
        <View style={styles.skeletonTabsRow}>
          <View style={styles.skeletonTabs}>
            {TAB_TILE_WIDTHS.map((width) => (
              <LoadingTile
                key={width}
                width={width}
                style={styles.skeletonTab}
              />
            ))}
          </View>
          {seeAll}
        </View>
        {loading ? (
          <LoadingTile height={PAGE_HEIGHT + PILLS_HEIGHT} mx={16} />
        ) : (
          // A failed first load says so and offers a retry; drawn as the
          // skeleton it looked like loading forever (w21/262).
          <CardLoadFailure onRetry={onRetry} />
        )}
      </DashboardCard>
    );
  }

  // Pages carry no title of their own — the tab above already names them. The
  // caption says instead what the figure is: its basis and any omissions.
  const charts: { key: ChartKey; series: SeriesPoint[] }[] = [
    { key: "netWorth", series: netWorthSeries },
    { key: "assets", series: assetsSeries },
    { key: "liabilities", series: liabilitiesSeries },
  ];
  const rangeOptions = TIME_RANGES.map((key) => ({
    key,
    ...rangePillText(t, RANGE_LABEL_KEYS[key]),
  }));

  const pages = charts.map(({ key, series }) => {
    const chart = seriesToChartArray(
      filterBalanceSeriesByRange(series, range),
      t("noDataCharts"),
    );
    return (
      <InteractiveLineChartD3
        key={`${key}|${headerScope}`}
        // The tab above names the page for the eye, so no heading is drawn;
        // a screen reader still gets which curve it is (w21/441, w21/499).
        a11yLabel={t(key)}
        footnote={footnotes[key]}
        omissions={omissionsOf(key, series, range)}
        labels={chart.labels}
        periods={chart.periods}
        numbers={chart.numbers}
        baseline={balanceSeriesBaseline(series, range)}
        currency={currency}
        height={CHART_HEIGHT}
        onHeaderLayout={handleHeaderLayout}
      />
    );
  });

  return (
    <DashboardCard bleed>
      {/* Crossfades in over the skeleton, which is sized to this same block. */}
      <FadeInView>
        <SegmentedPages
          tabs={charts.map(({ key }) => t(key))}
          pages={pages}
          height={pageHeight}
          trailing={seeAll}
          header={(activeIndex) => (
            <View style={{ minHeight: captionHeight ?? 0 }}>
              {captions[charts[activeIndex].key] !== undefined && (
                <PressableScale
                  key={captionScope}
                  style={styles.caption}
                  onPress={() => onCaptionPress(charts[activeIndex].key)}
                  accessibilityRole="button"
                  accessibilityLabel={captions[charts[activeIndex].key]}
                  accessibilityHint={t("valuationDetailsHint")}
                  // The slot holds the line's margin too, or a page without a
                  // status line would sit that much higher.
                  onLayout={(event) =>
                    handleCaptionLayout(
                      event.nativeEvent.layout.height +
                        styles.caption.marginBottom,
                    )
                  }
                >
                  <Text style={[styles.captionText, { color: theme.black80 }]}>
                    {captions[charts[activeIndex].key]}
                  </Text>
                  <Ionicons
                    name={directionalIcon("chevron-forward")}
                    size={14}
                    color={theme.black80}
                    style={styles.captionChevron}
                  />
                </PressableScale>
              )}
            </View>
          )}
        />
        {/* Outside the pager: one row of pills driving whichever curve is
            shown, so switching tabs keeps the selected range. */}
        <TimeRangePills
          value={range}
          options={rangeOptions}
          onChange={setRange}
          endsCard
        />
      </FadeInView>
    </DashboardCard>
  );
}
