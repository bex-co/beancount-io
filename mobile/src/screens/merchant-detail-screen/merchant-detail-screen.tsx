import { useLoadedDepth, usePageGate } from "@/common/loaded-depth";
import { merchantDateRangeText } from "./selectors/merchant-date-range";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLedgerRootNames } from "@/common/hooks/use-ledger-root-names";
import {
  ActivityIndicator,
  SectionList,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Stack, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NetworkStatus, useReactiveVar } from "@apollo/client";
import {
  fontSizes,
  fontWeights,
  gutter,
  relaxLineHeights,
  space,
  useTheme,
} from "@/common/theme";
import { switchTrackProps } from "@/common/theme/switch-colors";
import { contentColumn } from "@/common/content-column";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { useToday } from "@/common/hooks/use-today";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { ColorTheme } from "@/types/theme-props";
import {
  useGetLedgerJournalQuery,
  useQueryShellQuery,
} from "@/generated-graphql/graphql";
import { LedgerGuard, useLedgerGuard } from "@/components/ledger-guard";
import { RouteLedgerUnavailable } from "@/components/route-ledger-unavailable";
import { bindRouteLedger } from "@/common/route-ledger";
import {
  aggregatePayees,
  PAYEE_ROLLUP_BQL,
} from "@/screens/merchants-screen/selectors/aggregate-payees";
import { merchantSpellings } from "@/screens/merchant-detail-screen/selectors/merchant-spellings";
import { ThemedRefreshControl } from "@/components/dashboard-scroll-view";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { AmountText } from "@/components/amount-text";
import { StaleDataBanner } from "@/components/stale-data-banner";
import { CardLoadFailure } from "@/components/card-load-failure";
import { isShowingStaleDataFromQueries } from "@/common/apollo/stale-data";
import { HERO_AMOUNT_FIT } from "@/components/amount-text/hero-amount-fit";
import {
  merchantRecurringOverridesVar,
  overrideFor,
  toggleRecurringOverride,
} from "@/common/vars/merchant-recurring-overrides";
import { cadenceLabelKey } from "@/screens/merchants-screen/selectors/merchant-sections";
import {
  endedBeforeSeriesWindow,
  resolveRecurringVerdict,
} from "@/screens/merchants-screen/selectors/resolve-recurring";
import { usePayeeRecurrence } from "@/screens/merchants-screen/use-payee-recurrence";
import { EntryRow } from "@/screens/transactions-screen/entry-row";
import {
  journalListKey,
  journalRowKeys,
  mergeJournalPage,
} from "@/screens/transactions-screen/utils/merge-journal-page";
import { DateSectionHeader } from "@/screens/transactions-screen/date-section-header";
import {
  DirectiveType,
  JournalDirectiveType,
  isJournalTransaction,
} from "@/screens/transactions-screen/types";
import {
  JournalSection,
  groupToSections,
} from "@/screens/transactions-screen/utils/transaction-display-utils";
import { openTransactionDetail } from "@/screens/transaction-detail-screen/open-transaction-detail";
import {
  filterExactPayee,
  parseSpellings,
  exactPayeeFilter,
} from "./selectors/filter-exact-payee";
import {
  asPaidTotals,
  buildMerchantDailyMetaBql,
  buildMerchantDailyMoneyBql,
  buildMerchantDailyTotalsBql,
  buildMerchantDailyWeightsBql,
  composeMerchantStats,
  mapMerchantDailyMeta,
  mapMerchantDailyTotals,
  pricedTotals,
  splitMerchantMeta,
  splitMerchantTotals,
} from "./selectors/merchant-stats";
import { useLedgerReadContext } from "@/common/hooks/use-ledger-read-context";
import {
  formatMerchantRowsTotals,
  formatMerchantTotals,
  totalInSentence,
} from "./selectors/format-merchant-total";
import { MerchantDetailSkeleton } from "./merchant-detail-skeleton";
import { merchantKey } from "@/common/merchant-key";
import { localizeDigits } from "@/common/date-format";
import { useRouteParams } from "@/common/hooks/use-route-params";
import { useHeldReads } from "./use-held-reads";

const PAGE_SIZE = 20;
const DIRECTIVE_TYPES = [DirectiveType.TRANSACTION];

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
    list: {
      flex: 1,
    },
    listContent: {
      // Capped centered column on iPad; a no-op on phones (w21/m2).
      ...contentColumn,
      flexGrow: 1,
    },
    header: {
      paddingHorizontal: gutter,
      paddingTop: space.lg,
      paddingBottom: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.black20,
      gap: space.sm,
    },
    logoRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
    },
    headerText: {
      flex: 1,
    },
    payeeName: {
      fontSize: fontSizes.xxl,
      lineHeight: 28,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      textAlign: LEADING_TEXT_ALIGN,
    },
    count: {
      marginTop: 2,
      fontSize: fontSizes.sm,
      lineHeight: 18,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: space.sm,
    },
    chip: {
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
      borderRadius: 8,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.controlBorder,
      backgroundColor: theme.black10,
    },
    chipText: {
      fontSize: fontSizes.sm,
      lineHeight: 18,
      fontWeight: fontWeights.medium,
      color: theme.black90,
    },
    totalLine: {
      fontSize: fontSizes.lg,
      // Not a lineHeight: it shrinks to fit (see HERO_AMOUNT_FIT).
      minHeight: 22,
      fontWeight: fontWeights.medium,
      color: theme.black90,
    },
    dateRange: {
      fontSize: fontSizes.sm,
      lineHeight: 18,
      color: theme.black80,
      fontVariant: ["tabular-nums"],
      textAlign: LEADING_TEXT_ALIGN,
    },
    toggleRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.md,
      paddingVertical: space.sm,
      marginTop: space.xs,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.black20,
    },
    toggleCopy: {
      flex: 1,
      gap: 4,
    },
    toggleTitle: {
      fontSize: fontSizes.lg,
      lineHeight: 22,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      textAlign: LEADING_TEXT_ALIGN,
    },
    toggleHelper: {
      fontSize: fontSizes.sm,
      lineHeight: 18,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    emptyContainer: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 32,
      paddingVertical: 48,
    },
    emptyTitle: {
      fontSize: fontSizes.xxl,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      textAlign: "center",
      marginBottom: 8,
    },
    emptyMessage: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.regular,
      color: theme.black80,
      textAlign: "center",
      lineHeight: 24,
    },
    loadingFooter: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 16,
      paddingVertical: 20,
      gap: 8,
    },
    loadingFooterText: {
      fontSize: fontSizes.md,
      color: theme.black80,
      flexShrink: 1,
      textAlign: "center",
    },
  });

function MerchantDetailBody({
  payee,
  opened,
}: {
  payee: string;
  /** Every spelling the Merchants row merged, the displayed one first. */
  opened: readonly string[];
}) {
  const ledgerId = useLedgerGuard();
  const router = useRouter();
  const baseStyles = useThemeStyle(getStyles);
  const insets = useSafeAreaInsets();
  const theme = useTheme().colorTheme;
  const { t, locale } = useTranslations();
  // Texts are keyed on it to re-measure after a live text-size change
  // (mobile/AGENTS.md, w22/019, w23-routine/268).
  const { fontScale } = useWindowDimensions();
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [baseStyles, fontScale],
  );
  const today = useToday();
  const overrides = useReactiveVar(merchantRecurringOverridesVar);
  // Totals in currencies that share a symbol read by code, the ledger's own
  // keeping it (w21/535); the list's recurrence reads in it too.
  const { primaryCurrency } = useLedgerReadContext(ledgerId!);
  const series = usePayeeRecurrence(ledgerId, primaryCurrency);
  const { refetch: refetchSeries } = series;
  // The Merchants list's own rollup, refreshed after a write: an edit that
  // recased the payee moves the spellings the detail reads by (w21/724).
  const {
    data: rollup,
    error: rollupError,
    refetch: refetchRollup,
  } = useQueryShellQuery({
    variables: { ledgerId: ledgerId!, query: PAYEE_ROLLUP_BQL },
    skip: !ledgerId,
  });
  const spellings = useMemo(
    () =>
      merchantSpellings(
        opened,
        aggregatePayees(rollup?.queryShell?.table ?? null),
      ),
    [opened, rollup?.queryShell?.table],
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  /** A pull is on, or the reads its answer led to are. */
  const pulledRef = useRef(false);
  // The row count at which a page came back with nothing new: the list stops
  // there instead of asking again, until it reloads to another length. Replaces
  // a page counter that only went up, so the list stopped at 500 rows and, after
  // every edit reloaded it from the top, ever sooner (w21/952).
  const stalledAtRef = useRef<number | null>(null);

  // One read per figure, by day and free of today's date, split at today here:
  // what was paid apart from what is pre-entered after it (w21/796). A date in
  // the statement changed its cache key daily, so a merchant opened offline the
  // next day showed its load error over cached rows (w21/918).
  const metaBql = useMemo(
    () => buildMerchantDailyMetaBql(spellings),
    [spellings],
  );
  const { expenses, income, assets, liabilities } = useLedgerRootNames();
  const totalsBql = useMemo(
    () => buildMerchantDailyTotalsBql(spellings, { expenses, income }),
    [spellings, expenses, income],
  );
  const weightsBql = useMemo(
    () => buildMerchantDailyWeightsBql(spellings, { expenses, income }),
    [spellings, expenses, income],
  );
  const {
    data: weightsData,
    error: weightsError,
    networkStatus: weightsStatus,
    refetch: refetchWeights,
  } = useQueryShellQuery({
    variables: { ledgerId: ledgerId!, query: weightsBql },
    skip: !ledgerId,
  });
  const moneyBql = useMemo(
    () => buildMerchantDailyMoneyBql(spellings, { assets, liabilities }),
    [spellings, assets, liabilities],
  );
  const {
    data: moneyData,
    error: moneyError,
    networkStatus: moneyStatus,
    refetch: refetchMoney,
  } = useQueryShellQuery({
    variables: { ledgerId: ledgerId!, query: moneyBql },
    skip: !ledgerId,
  });

  const {
    data: metaData,
    loading: metaLoading,
    error: metaError,
    networkStatus: metaStatus,
    refetch: refetchMeta,
  } = useQueryShellQuery({
    variables: { ledgerId: ledgerId!, query: metaBql },
    skip: !ledgerId,
  });

  const {
    data: totalsData,
    loading: totalsLoading,
    error: totalsError,
    networkStatus: totalsStatus,
    refetch: refetchTotals,
  } = useQueryShellQuery({
    variables: { ledgerId: ledgerId!, query: totalsBql },
    skip: !ledgerId,
  });

  // Quoted-and-escaped STRING literal: a bare needle makes the advanced-filter
  // lexer reject an apostrophe ("Lowe's") or a period ("Ethereum 2.0"), which
  // failed the journal while the BQL-driven header still loaded.
  // Only this merchant's rows are paged: a free-text match on the payee also
  // took longer names and narrations, and the 500-entry cap then cut the
  // merchant's own rows off (w21/181).
  const journalFilter = useMemo(() => exactPayeeFilter(spellings), [spellings]);

  const {
    data: journalData,
    loading: journalLoading,
    error: journalError,
    refetch: refetchJournal,
    fetchMore,
    networkStatus,
  } = useGetLedgerJournalQuery({
    variables: {
      ledgerId: ledgerId!,
      query: {
        offset: 0,
        limit: PAGE_SIZE,
        directiveTypes: DIRECTIVE_TYPES,
        filter: journalFilter || undefined,
      },
    },
    skip: !ledgerId,
    notifyOnNetworkStatusChange: true,
  });

  // The page changes once, when every read of a pull has answered: those it
  // started, and those by other spellings that its answer brought.
  const readingAnew = [
    metaStatus,
    totalsStatus,
    weightsStatus,
    moneyStatus,
    networkStatus,
  ].some(
    (status) =>
      status === NetworkStatus.loading || status === NetworkStatus.setVariables,
  );
  const reading = isRefreshing || readingAnew;
  useEffect(() => {
    if (!reading) pulledRef.current = false;
  }, [reading]);
  const shown = useHeldReads(
    {
      meta: metaData,
      totals: totalsData,
      weights: weightsData,
      money: moneyData,
      detections: series.detections,
      enoughHistory: series.enoughHistory,
    },
    reading,
  );
  const { detections, enoughHistory } = shown;
  const metaTable = shown.meta?.queryShell?.table;
  const totalsTable = shown.totals?.queryShell?.table;
  const weightsTable = shown.weights?.queryShell?.table;
  const moneyTable = shown.money?.queryShell?.table;
  const stats = useMemo(() => {
    const meta = splitMerchantMeta(
      mapMerchantDailyMeta(metaTable ?? null),
      today,
    );
    const totals = splitMerchantTotals(
      mapMerchantDailyTotals(totalsTable ?? null),
      today,
    );
    return composeMerchantStats(meta.paid, totals.paid, {
      meta: meta.scheduled,
      totals: totals.scheduled,
    });
  }, [metaTable, totalsTable, today]);

  const paidTotals = stats?.totalsByCurrency ?? [];
  const scheduledTotals = stats?.scheduledTotalsByCurrency ?? [];
  // What the rows add up to, when legs were priced into another currency.
  const priced = pricedTotals(
    paidTotals,
    splitMerchantTotals(mapMerchantDailyTotals(weightsTable ?? null), today)
      .paid,
  );
  // What the rows add up to in the money they were paid with, when a currency
  // of it is on none of the lines above (w23-routine/450).
  const asPaid = asPaidTotals(
    paidTotals,
    priced,
    mapMerchantDailyTotals(moneyTable ?? null),
    today,
  );
  // A symbol is told apart across all the lines, not within each (w21/897).
  const lineCurrencies = [
    ...paidTotals,
    ...scheduledTotals,
    ...priced,
    ...asPaid,
  ].map((row) => row.currency);
  const totalLines = formatMerchantTotals(
    paidTotals,
    primaryCurrency,
    lineCurrencies,
  );
  const scheduledLines = formatMerchantTotals(
    scheduledTotals,
    primaryCurrency,
    lineCurrencies,
  );
  const pricedLines = formatMerchantTotals(
    priced,
    primaryCurrency,
    lineCurrencies,
  );
  const asPaidLines = formatMerchantRowsTotals(asPaid, primaryCurrency);

  const rawEntries = useMemo(
    () =>
      (journalData?.getLedgerJournal.data ||
        []) as unknown as JournalDirectiveType[],
    [journalData?.getLedgerJournal.data],
  );

  const rawTotal = journalData?.getLedgerJournal.total;
  const total = typeof rawTotal === "number" ? rawTotal : 0;
  const hasMore =
    rawEntries.length < total && stalledAtRef.current !== rawEntries.length;
  const isLoadingMore = networkStatus === NetworkStatus.fetchMore;

  const detection = detections.get(merchantKey(payee)) ?? null;
  const resolved = useMemo(
    () =>
      resolveRecurringVerdict(
        detection,
        overrideFor(overrides, ledgerId!, payee),
        enoughHistory.has(merchantKey(payee)),
        endedBeforeSeriesWindow(stats?.lastDate, today),
      ),
    [detection, overrides, ledgerId, payee, enoughHistory, stats, today],
  );

  // The list the query shows; a page asked for another is dropped (w21/116).
  const listKey = journalListKey(ledgerId ?? "", {
    filter: journalFilter || undefined,
  });
  // One page at a time, merged only after the rows it was asked after; a
  // re-run of page one ends the fetchMore status while a page is still on its
  // way (w23-routine/376).
  const pages = usePageGate(listKey, networkStatus);

  const loadMore = useCallback(
    async (limit = PAGE_SIZE) => {
      if (!hasMore || journalLoading || !ledgerId) {
        return;
      }
      const page = pages.start(rawEntries.length);
      if (!page) return;
      // An entry added elsewhere shifted the pages; reload from the top, where
      // it now sits (w21/035).
      let listMoved = false;
      let merged = false;
      let gained = false;
      try {
        await fetchMore({
          variables: {
            ledgerId,
            query: {
              offset: rawEntries.length,
              limit,
              directiveTypes: DIRECTIVE_TYPES,
              filter: journalFilter || undefined,
            },
          },
          updateQuery: (prev, { fetchMoreResult }) => {
            // Requested for a list no longer shown (w21/116), or after rows
            // a re-run of page one has since replaced (w23-routine/376).
            if (!page.fits(prev?.getLedgerJournal?.data)) return prev;
            merged = true;
            if (!fetchMoreResult?.getLedgerJournal?.data) {
              return prev;
            }
            const { data, overlapped } = mergeJournalPage(
              prev.getLedgerJournal.data || [],
              fetchMoreResult.getLedgerJournal.data,
              {
                loaded: prev.getLedgerJournal.total,
                page: fetchMoreResult.getLedgerJournal.total,
              },
            );
            listMoved = overlapped;
            gained = data.length > (prev.getLedgerJournal.data || []).length;
            return {
              ...prev,
              getLedgerJournal: {
                ...prev.getLedgerJournal,
                data,
                total: fetchMoreResult.getLedgerJournal.total,
              },
            };
          },
        });
        // A dropped page says nothing about where this list ends.
        if (merged && !gained && !listMoved) {
          stalledAtRef.current = rawEntries.length;
        }
        if (listMoved) void refetchJournal().catch(() => undefined);
      } catch (err) {
        console.error("Error loading more merchant transactions:", err);
      } finally {
        page.end();
      }
    },
    [
      pages,
      hasMore,
      journalLoading,
      ledgerId,
      rawEntries.length,
      fetchMore,
      refetchJournal,
      journalFilter,
    ],
  );

  // A foreground refresh, a tab's return or a write re-runs page one; the rows
  // the reader had scrolled to stay on screen until they are read again
  // (w21/526, w23-routine/375). Paging counts `rawEntries`; the list renders
  // `shownEntries`.
  const { rows: shownEntries, forget: forgetDepth } = useLoadedDepth(
    {
      listKey,
      rows: rawEntries,
      total,
      networkStatus,
    },
    (limit) => loadMore(limit),
  );

  const rowKeys = useMemo(() => journalRowKeys(shownEntries), [shownEntries]);

  const transactions = useMemo(
    () =>
      filterExactPayee(shownEntries.filter(isJournalTransaction), spellings),
    [shownEntries, spellings],
  );

  // Held with the header, so that the rows and the count change together.
  const { rows } = useHeldReads(
    { rows: journalData && { transactions, rowKeys } },
    reading,
  );
  const sections = useMemo(
    () => groupToSections(rows?.transactions ?? [], "", locale),
    [rows?.transactions, locale],
  );

  // Free-text pages are noisy; keep filling until we have a screenful of
  // exact matches or the window is exhausted.
  useEffect(() => {
    if (
      // During a pull the spellings that say which rows match may be old.
      !isRefreshing &&
      !journalLoading &&
      !isLoadingMore &&
      hasMore &&
      transactions.length < PAGE_SIZE
    ) {
      void loadMore();
    }
  }, [
    isRefreshing,
    journalLoading,
    isLoadingMore,
    hasMore,
    transactions.length,
    loadMore,
  ]);

  const onRefresh = useCallback(async () => {
    setIsRefreshing(true);
    pulledRef.current = true;
    forgetDepth();
    stalledAtRef.current = null;
    // Every read the page's figures come from: the spellings and "Monthly"
    // kept what they were opened with (w23-routine/518). A read that failed
    // keeps what it showed, under the stale banner, or shows its own tile
    // (w23-routine/357), and does not stop the spinner before the others.
    await Promise.allSettled([
      refetchRollup(),
      refetchSeries(),
      refetchMeta(),
      refetchTotals(),
      refetchWeights(),
      refetchMoney(),
      refetchJournal(),
    ]);
    setIsRefreshing(false);
  }, [
    forgetDepth,
    refetchRollup,
    refetchSeries,
    refetchMeta,
    refetchTotals,
    refetchWeights,
    refetchMoney,
    refetchJournal,
  ]);

  const handleEntryPress = useCallback(
    (entry: JournalDirectiveType) => {
      if (!isJournalTransaction(entry)) {
        return;
      }
      openTransactionDetail(router, entry, ledgerId);
    },
    [router, ledgerId],
  );

  const onToggleRecurring = () => {
    toggleRecurringOverride(
      ledgerId!,
      payee,
      resolved.isRecurring,
      detection !== null,
    );
  };

  const statsLoading = (metaLoading || totalsLoading) && !stats;
  const journalInitialLoading = journalLoading && !rows && !journalError;
  const isInitialLoading = statsLoading || journalInitialLoading;
  // Stats and journal are independent; a journal failure must not hide stats.
  const fatalError = !stats && (metaError || totalsError);
  // A refresh that failed over rows already loaded keeps them, under the stale
  // banner; only a failed first load has nothing to list (w21/081, w21/575).
  const listError = rows ? undefined : journalError;
  // Try again re-reads only what failed, and leaves the pull spinner alone: the
  // tile shows its own progress (mobile/AGENTS.md; w23-routine/356). Returning
  // the reads keeps the tile busy until they settle.
  const retryList = () => {
    stalledAtRef.current = null;
    return refetchJournal();
  };
  // When the list failed too, the header's tile is the only one on screen
  // (listEmpty below), so its Try again reads the list as well.
  const retryStats = () =>
    Promise.all([
      refetchMeta(),
      refetchTotals(),
      refetchWeights(),
      refetchMoney(),
      listError ? retryList() : undefined,
    ]);

  const cadenceKey = cadenceLabelKey(resolved.cadence);
  // Label the setting, not the flip action — Switch already announces on/off.
  const toggleTitle = t("merchantsRecurringToggle");

  const listHeader = (
    <View style={styles.header} testID="merchant-stats-header">
      <View style={styles.logoRow}>
        <View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <AccountTypeIcon postings={[]} payee={payee} />
        </View>
        <View style={styles.headerText}>
          <Text
            key={`payee-${fontScale}`}
            style={styles.payeeName}
            numberOfLines={2}
          >
            {payee}
          </Text>
          {stats ? (
            <Text key={`count-${fontScale}`} style={styles.count}>
              {localizeDigits(
                t("merchantsTransactionCount", {
                  count: stats.transactionCount,
                }),
                locale,
              )}
            </Text>
          ) : null}
        </View>
      </View>

      {resolved.isRecurring && cadenceKey ? (
        <View style={styles.chipRow}>
          <View style={styles.chip} testID="merchant-cadence-chip">
            <Text key={`cadence-${fontScale}`} style={styles.chipText}>
              {t(cadenceKey)}
            </Text>
          </View>
        </View>
      ) : null}

      {stats?.totalsByCurrency.map((row, index) => (
        // A total must never ellipsize — "51,230.00…" loses its currency at
        // accessibility text sizes. AmountText caps the scale like every other
        // amount, and the hero fit shrinks a still-too-wide figure instead.
        <AmountText
          key={row.currency}
          style={styles.totalLine}
          {...HERO_AMOUNT_FIT}
        >
          {totalLines[index]}
        </AmountText>
      ))}

      {scheduledLines.map((line) => (
        // A sentence, not an amount: it wraps and grows with the text size
        // like the date line. AmountText's cap held it at 1.4× while the date
        // line reached 2.1× at AX2. totalInSentence keeps each amount in it
        // whole (w23-routine/405, /406).
        <Text key={`scheduled-${line}-${fontScale}`} style={styles.dateRange}>
          {t("merchantScheduledTotal", { amount: totalInSentence(line) })}
        </Text>
      ))}

      {pricedLines.map((line) => (
        <Text key={`priced-${line}-${fontScale}`} style={styles.dateRange}>
          {t("merchantTotalAtRates", { amount: totalInSentence(line) })}
        </Text>
      ))}

      {asPaidLines.map((line) => (
        <Text key={`as-paid-${line}-${fontScale}`} style={styles.dateRange}>
          {t("merchantTotalAsPaid", { amount: totalInSentence(line) })}
        </Text>
      ))}

      {stats?.firstDate && stats?.lastDate ? (
        <Text key={`range-${fontScale}`} style={styles.dateRange}>
          {merchantDateRangeText(
            stats.firstDate,
            stats.lastDate,
            today,
            locale,
            t,
          )}
        </Text>
      ) : null}

      <View style={styles.toggleRow}>
        <View style={styles.toggleCopy}>
          <Text key={`toggle-${fontScale}`} style={styles.toggleTitle}>
            {toggleTitle}
          </Text>
          <Text key={`helper-${fontScale}`} style={styles.toggleHelper}>
            {t("merchantsRecurringToggleHelper")}
          </Text>
        </View>
        <Switch
          testID="merchant-recurring-toggle"
          // The title and helper live in a sibling View, which carries no
          // accessibility relationship to the control — without these the
          // switch announces as an unnamed toggle. Switch already reports its
          // own checked state, so the label is the visible title only.
          accessibilityLabel={toggleTitle}
          accessibilityHint={t("merchantsRecurringToggleHelper")}
          value={resolved.isRecurring}
          onValueChange={onToggleRecurring}
          {...switchTrackProps(theme)}
          thumbColor={theme.white}
        />
      </View>
    </View>
  );

  // A failed header query used to drop the header silently whenever the rows
  // loaded, hiding the count, the totals and the Recurring toggle (w21/032).
  // A whole translated sentence, never transport text (w21/118), in the shared
  // leading tile as on every other screen (w23-routine/356). The list content
  // has no horizontal inset, so the tile keeps its gutter, in line with the
  // header's.
  const statsError = (
    <CardLoadFailure
      message={t("merchantDetailLoadError")}
      onRetry={retryStats}
    />
  );

  const listEmpty = isInitialLoading ? (
    <MerchantDetailSkeleton />
  ) : fatalError ? null : listError ? (
    // Under a header that loaded, what failed is its transactions, not the
    // merchant (w23-routine/356).
    <CardLoadFailure message={t("transactionsLoadError")} onRetry={retryList} />
  ) : (
    <View style={styles.emptyContainer}>
      <Text key={`empty-title-${fontScale}`} style={styles.emptyTitle}>
        {t("merchantDetailEmptyTitle")}
      </Text>
      <Text key={`empty-message-${fontScale}`} style={styles.emptyMessage}>
        {t("merchantDetailEmptyMessage")}
      </Text>
    </View>
  );

  if (isInitialLoading) {
    return <MerchantDetailSkeleton />;
  }

  return (
    <View style={styles.container} testID="merchant-detail">
      {isShowingStaleDataFromQueries([
        { data: rows, error: journalError },
        // The count, totals and date range a pull failed to refresh, as on
        // account detail's chart (w21/239). Only while the header is shown:
        // in its place, its tile says what failed (w23-routine/357). Weights
        // feed the total at the recorded rates, the money legs the total as
        // paid, the series "Monthly", and the rollup the spellings all of
        // them are read by: on screen too.
        { data: stats && shown.meta, error: metaError },
        { data: stats && shown.totals, error: totalsError },
        { data: stats && shown.weights, error: weightsError },
        { data: stats && shown.money, error: moneyError },
        { data: stats && series.data, error: series.error },
        { data: stats && rollup, error: rollupError },
      ]) ? (
        <StaleDataBanner />
      ) : null}
      <SectionList
        style={styles.list}
        // A pushed screen has no tab bar to clear the home indicator (w21/1001).
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom },
        ]}
        sections={listError ? [] : sections}
        keyExtractor={(item, index) =>
          // Unique per row: identical twins share a hash (w21/419).
          isJournalTransaction(item)
            ? (rows?.rowKeys.get(item) ?? item.entry_hash)
            : `row:${index}`
        }
        renderItem={({ item }) => (
          // A payment pre-entered for later reads Upcoming, as on
          // Transactions; without it it looked booked (w21/795).
          <EntryRow
            entry={item}
            onPress={() => handleEntryPress(item)}
            upcomingAfter={today}
          />
        )}
        renderSectionHeader={({ section }: { section: JournalSection }) => (
          <DateSectionHeader displayDate={section.displayDate} />
        )}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={fatalError ? statsError : listHeader}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={
          isLoadingMore ? (
            <View style={styles.loadingFooter}>
              <ActivityIndicator color={theme.black60} />
              <Text
                key={`loading-more-${fontScale}`}
                style={styles.loadingFooterText}
              >
                {t("merchantDetailLoadingMore")}
              </Text>
            </View>
          ) : null
        }
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.4}
        refreshControl={
          <ThemedRefreshControl
            refreshing={isRefreshing || (readingAnew && pulledRef.current)}
            onRefresh={onRefresh}
          />
        }
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

function MerchantDetailRoute({
  payee,
  otherSpellings,
  ledger,
}: {
  payee: string;
  otherSpellings: readonly string[];
  ledger?: string;
}) {
  const { t } = useTranslations();
  const selectedLedgerId = useLedgerGuard();
  const binding = bindRouteLedger(ledger, selectedLedgerId);
  const opened = useMemo(
    () => [payee, ...otherSpellings],
    [payee, otherSpellings],
  );

  if (binding.status === "mismatch") {
    // A revived merchant from another ledger: its stats and journal would be
    // the new ledger's (usually empty) results under this payee's name, and
    // its recurring toggle would write the new ledger's override.
    return (
      <RouteLedgerUnavailable
        title={payee}
        message={t("merchantDetailUnavailable")}
      />
    );
  }
  return (
    <MerchantDetailBody
      // It holds what it shows while it reads: never another merchant's, nor
      // another ledger's.
      key={`${selectedLedgerId}:${payee}`}
      payee={payee}
      opened={opened}
    />
  );
}

export function MerchantDetailScreen() {
  // `ledger` binds the entry to the ledger it was opened for; see
  // `common/route-ledger` for why the ambient selection is not enough.
  const params = useRouteParams<{
    payee?: string;
    otherSpellings?: string;
    ledger?: string;
  }>();
  const raw = params.payee;
  const payee = Array.isArray(raw) ? raw[0] : raw;
  const otherSpellings = useMemo(
    () => parseSpellings(params.otherSpellings),
    [params.otherSpellings],
  );
  const theme = useTheme().colorTheme;

  if (!payee) {
    return (
      <>
        <Stack.Screen options={{ title: "" }} />
        <View style={{ flex: 1, backgroundColor: theme.white }} />
      </>
    );
  }

  return (
    <LedgerGuard>
      <Stack.Screen
        options={{
          title: payee,
          contentStyle: { backgroundColor: theme.white },
        }}
      />
      <MerchantDetailRoute
        payee={payee}
        otherSpellings={otherSpellings}
        ledger={params.ledger}
      />
    </LedgerGuard>
  );
}
