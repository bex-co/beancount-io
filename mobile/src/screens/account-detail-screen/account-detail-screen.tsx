import { useLoadedDepth, usePageGate } from "@/common/loaded-depth";
import { contentPadding } from "@/common/screen-util";
import { isUnitsHeldAtCost } from "@/common/balance-display";
import { useGuest } from "@/common/guest/guest-context";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  SectionList,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useRouter } from "expo-router";
import { NetworkStatus, useApolloClient } from "@apollo/client";
import { ColorTheme } from "@/types/theme-props";
import { fontSizes, fontWeights, useTheme } from "@/common/theme";
import { contentColumn } from "@/common/content-column";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { selectReadContextState } from "@/common/apollo/card-load-state";
import { BalanceChartCard, StaleDataBanner } from "@/components";
import { isShowingStaleDataFromQueries } from "@/common/apollo/stale-data";
import { selectChartFailed } from "./selectors/select-chart-failed";
import {
  LedgerGuard,
  LedgerOpening,
  useLedgerGuard,
} from "@/components/ledger-guard";
import { ThemedRefreshControl } from "@/components/dashboard-scroll-view";
import { LoadMoreFailed } from "@/components/load-more-failed";
import { useLedgerReadContext } from "@/common/hooks/use-ledger-read-context";
import { useAccountReport } from "@/screens/accounts-screen/hooks/use-account-report";
import { useTrialBalance } from "@/screens/accounts-screen/hooks/use-trial-balance";
import { selectTrialBalanceAccount } from "@/components/account-list/select-trial-balance";
import {
  NET_WORTH_SIGN,
  accountCategory,
} from "@/components/account-list/select-account-list";
import {
  ACCOUNT_JOURNAL_PAGE_SIZE,
  useAccountJournal,
} from "@/screens/accounts-screen/hooks/use-account-journal";
import { BALANCE_CONVERSION, throughToday } from "@/common/balance-util";
import { balanceNotes, valuationDetails } from "@/common/valuation";
import { isolateAccountPath } from "@/common/bidi";
import { AccountText } from "@/components/account-text";
import { ValuationSheet } from "@/components/valuation-sheet";
import { useLedgerAccess } from "@/common/hooks/use-ledger-access";
import { useLedgerPrices } from "@/common/hooks/use-ledger-prices";
import { useToday } from "@/common/hooks/use-today";
import { useAccountCloseDates } from "@/common/hooks/use-account-close-dates";
import { closedAccountMark } from "@/common/closed-account-mark";
import {
  ACCOUNT_CLOSE_DATE_QUERIES,
  refetchNamedQueries,
} from "@/common/apollo/refresh-named-queries";
import { formatExactUnits, formatUnits } from "@/common/number-utils";
import { partSeparator } from "@/common/number-locale";
import {
  selectAccountBalanceDisplay,
  selectAccountBalancePoints,
  selectAccountBalanceSeries,
  selectAccountUnitsExactFigures,
  selectAccountUnitsPoints,
  selectAccountUnitsScale,
  selectAccountUnitsSeries,
} from "@/screens/account-detail-screen/selectors/select-account-balance-series";
import {
  AccountJournalItem,
  AccountJournalRow,
  AccountJournalSection,
  accountJournalItemKeys,
  hasMoreAccountJournal,
  accountJournalPageOverlapped,
  mergeAccountJournalItems,
  selectAccountJournalRows,
  groupAccountJournalRowsToSections,
} from "@/screens/account-detail-screen/selectors/select-account-journal";
import {
  JournalDirectiveType,
  isJournalTransaction,
} from "@/screens/transactions-screen/types";
import { openTransactionDetail } from "@/screens/transaction-detail-screen/open-transaction-detail";
import { AccountEntryRow } from "@/screens/account-detail-screen/components/account-entry-row";
import { DateSectionHeader } from "@/screens/transactions-screen/date-section-header";
import { AccountJournalListEmpty } from "./components/account-journal-empty";
import { selectAccountDetailTarget } from "@/screens/account-detail-screen/select-account-detail-target";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { RouteLedgerUnavailable } from "@/components/route-ledger-unavailable";
import { useRouteParams } from "@/common/hooks/use-route-params";

/** Leaf segment for the compact navigation title. */
function accountLeafName(account: string): string {
  const parts = account.split(":");
  return parts[parts.length - 1] || account;
}

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
    accountPath: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.text01,
      paddingHorizontal: 16,
      paddingTop: 8,
      textAlign: LEADING_TEXT_ALIGN,
    },
    // "Closed · <date>" under the path, as the Accounts row reads it.
    closedMark: {
      fontSize: fontSizes.sm,
      color: theme.black80,
      paddingHorizontal: 16,
      paddingTop: 2,
      textAlign: LEADING_TEXT_ALIGN,
    },
    sectionTitle: {
      fontSize: fontSizes.xl,
      fontWeight: fontWeights.medium,
      color: theme.text01,
      marginTop: 4,
      marginBottom: 8,
      paddingHorizontal: 16,
      textAlign: LEADING_TEXT_ALIGN,
    },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 20,
      gap: 8,
    },
    footerText: {
      fontSize: fontSizes.md,
      color: theme.black80,
    },
    chartContainer: {
      // The chart fills this container: padded by 10 it sat flush left with
      // 12 pt spare on the right (w21/220).
      paddingHorizontal: contentPadding,
    },
  });

const AccountDetailScreenImpl = ({
  account,
}: {
  account: string;
}): JSX.Element => {
  const ledgerId = useLedgerGuard();
  const router = useRouter();
  const guest = useGuest();
  const { t, locale } = useTranslations();
  const styles = useThemeStyle(getStyles);
  // Keys re-measure the Texts after a live text-size change (w22/023); the
  // memoized header rebuilds with it.
  const { fontScale } = useWindowDimensions();
  // `.name` is the *resolved* theme — `themeVar` itself can hold "system", so
  // comparing that to "dark" gave every system-theme user the light indicator.
  const { colorTheme: theme, name: themeName } = useTheme();

  const {
    primaryCurrency: currency,
    data: ledgerReadData,
    error: ledgerReadError,
    refetch: ledgerMetaRefetch,
  } = useLedgerReadContext(ledgerId);
  // Until the read context lands the currency is a blind "USD"; a failed one
  // leaves it so for good. Held like the account's own reads (w21/406).
  const contextState = selectReadContextState(ledgerReadData, ledgerReadError);
  // Income, Expenses and Equity mirror net worth, so their changes color the
  // other way round; the figures themselves keep the ledger's sign (w0/033).
  const roots = ledgerReadData?.getLedger.options;
  const category = accountCategory(account, {
    assets: roots?.nameAssets,
    liabilities: roots?.nameLiabilities,
    equity: roots?.nameEquity,
    income: roots?.nameIncome,
    expenses: roots?.nameExpenses,
  });
  const netWorthSign = category ? NET_WORTH_SIGN[category] : 1;

  const {
    data: reportData,
    loading: reportLoading,
    error: reportError,
    refetch: reportRefetch,
  } = useAccountReport(ledgerId, account);
  // The same report in units says what the account holds, and that decides how
  // every figure on this screen reads: one commodity reads in its units, with
  // its value at market or at cost; anything else stays a money total at
  // market (see `selectBalanceDisplay`). The journal keeps each posting at cost.
  const {
    data: unitsReportData,
    loading: unitsReportLoading,
    error: unitsReportError,
    refetch: unitsReportRefetch,
  } = useAccountReport(ledgerId, account, undefined, undefined, "units");
  // And by cost, so the header's valuation tells a lot's cost currency from
  // cash of the same currency (w21/554, w21/556).
  const {
    data: byCostReportData,
    loading: byCostReportLoading,
    refetch: byCostReportRefetch,
  } = useAccountReport(
    ledgerId,
    account,
    undefined,
    undefined,
    "units_by_cost",
  );
  // First loads only: a refetch keeps showing what is already there.
  const reportPending = reportLoading && !reportData;
  const unitsReportPending = unitsReportLoading && !unitsReportData;
  // Which commodities had a price, so the header can say which basis it read.
  const {
    prices,
    managed,
    data: pricesData,
    loading: pricesLoading,
    refetch: pricesRefetch,
  } = useLedgerPrices(ledgerId);
  // The Accounts tab's own market read — already cached, since that tab stays
  // mounted — so a commodity's value here is the figure its row shows.
  const today = useToday();
  const {
    data: accountsData,
    loading: accountsLoading,
    refetch: accountsRefetch,
  } = useTrialBalance(ledgerId, throughToday(today));
  // A closed account that still holds money read as a live one here; marked
  // from the cached close dates, never waited for (w23-routine/345).
  const closeDates = useAccountCloseDates(ledgerId);
  const closedMark = closedAccountMark(account, today, closeDates, t, locale);
  const valuationPending =
    (pricesLoading && !pricesData) ||
    (accountsLoading && !accountsData) ||
    (byCostReportLoading && !byCostReportData);
  // The account's balance at the ledger's latest prices, as its Accounts row
  // reads it (w21/179).
  const currentBalance = useMemo(
    () => selectTrialBalanceAccount(accountsData, account),
    [accountsData, account],
  );
  const display = useMemo(
    () =>
      selectAccountBalanceDisplay(
        currency,
        reportData,
        unitsReportData,
        prices,
        today,
        currentBalance,
        managed,
        byCostReportData,
      ),
    [
      currency,
      reportData,
      unitsReportData,
      byCostReportData,
      prices,
      today,
      accountsData,
      account,
      managed,
    ],
  );
  const units = display.kind === "units" ? display.units : null;
  const unitsCurrency = units?.currency;
  const unitsScale = units?.scale;
  // Lots held at cost, or a commodity: the units keep their recorded digits.
  // Money in another currency reads at least its minor unit (w23-routine/396).
  const heldAtCost = isUnitsHeldAtCost(display);
  const journalConversion = unitsCurrency ? "units" : BALANCE_CONVERSION;

  const {
    data: journalData,
    loading: journalLoading,
    error: journalError,
    refetch: journalRefetch,
    fetchMore,
    networkStatus,
  } = useAccountJournal(
    ledgerId,
    account,
    { conversion: journalConversion },
    // Held until the units report settles — it is what decides the conversion,
    // so a read any earlier could arrive in one about to be replaced.
    unitsReportPending,
  );

  const balanceSeries = useMemo(
    () =>
      unitsCurrency
        ? selectAccountUnitsSeries(unitsCurrency, unitsReportData, today)
        : selectAccountBalanceSeries(
            currency,
            reportData,
            currentBalance ? { balance: currentBalance, today } : undefined,
            today,
          ),
    [
      currency,
      reportData,
      unitsCurrency,
      unitsReportData,
      currentBalance,
      today,
    ],
  );
  // The balances behind that curve: a month that held euros, exchanged since,
  // names them, or the curve reads the exchange as a gain (w31-routine/796).
  const chartBalances = useMemo(
    () =>
      unitsCurrency
        ? selectAccountUnitsPoints(unitsReportData, today)
        : selectAccountBalancePoints(reportData, currentBalance, today),
    [reportData, unitsCurrency, unitsReportData, currentBalance, today],
  );
  // Every chart point and change at the widest scale the series holds, not
  // the latest balance's (w21/125).
  const chartScale = Math.max(
    unitsScale ?? 0,
    unitsCurrency ? selectAccountUnitsScale(unitsCurrency, unitsReportData) : 0,
  );
  // A figure a double cannot hold prints the ledger's digits (w21/782).
  const exactFigures = useMemo(
    () =>
      unitsCurrency === undefined
        ? undefined
        : selectAccountUnitsExactFigures(unitsCurrency, unitsReportData, today),
    [unitsCurrency, unitsReportData, today],
  );
  const formatChartValue = useMemo(
    () =>
      unitsCurrency === undefined
        ? undefined
        : (value: number, includePlus?: boolean) => {
            const exact = exactFigures?.get(value);
            return (
              (exact !== undefined
                ? formatExactUnits(
                    exact,
                    unitsCurrency,
                    includePlus,
                    heldAtCost,
                  )
                : null) ??
              formatUnits(
                value,
                unitsCurrency,
                chartScale,
                includePlus,
                heldAtCost,
              )
            );
          },
    [unitsCurrency, chartScale, exactFigures, heldAtCost],
  );
  const chartLabel = [
    t("balance"),
    ...balanceNotes(display, currency, t, locale),
  ].join(partSeparator(locale));
  // The status line opens the holdings it counts, as Home's does: "1 not in
  // total" named an amount shown nowhere on this screen (w21/742).
  const { canWrite } = useLedgerAccess();
  const [valuationOpen, setValuationOpen] = useState(false);
  const details = valuationDetails(display.valuation);
  const openValuation = useMemo(
    () => (details ? () => setValuationOpen(true) : undefined),
    [details],
  );

  const [lastJournalPage, setLastJournalPage] = useState<{
    incoming: number;
    added: number;
  } | null>(null);

  useEffect(() => {
    setLastJournalPage(null);
  }, [account, ledgerId, journalConversion]);

  const items = useMemo(
    () => journalData?.getLedgerAccountJournal.items ?? [],
    [journalData],
  );
  const total = journalData?.getLedgerAccountJournal.total ?? 0;

  // An old or mistyped link's account read as a real one at "$0.00"
  // (w23-routine/459). The ledger has it when either read names it: the tree
  // lists the five roots and every posted account, opened or not, and the
  // journal counts any entry on it or beneath it, its `open` and `close`
  // included. Unknown takes both answers: until then, or when one fails, the
  // page stays.
  const notInTree = accountsData !== undefined && currentBalance === undefined;
  const accountUnknown =
    notInTree && journalData?.getLedgerAccountJournal.total === 0;
  // The chart holds its tile until the journal says which, not "$0.00" first.
  const accountUndecided = notInTree && journalLoading && !journalData;

  const hasMore = hasMoreAccountJournal(
    items.length,
    total,
    lastJournalPage ?? undefined,
  );
  const isLoadingMore = networkStatus === NetworkStatus.fetchMore;
  const isInitialLoading =
    ((journalLoading || unitsReportPending) && items.length === 0) ||
    contextState === "loading";

  // The list whose next page failed to load, so another account or ledger
  // starts clean. While set, scrolling to the end does not ask again; Retry
  // does (w21/353).
  const listKey = `${ledgerId}|${account}|${journalConversion}`;
  const [loadMoreFailedFor, setLoadMoreFailedFor] = useState<string | null>(
    null,
  );
  const loadMoreFailed = loadMoreFailedFor === listKey;
  // Apollo applies a page to the query's variables when it lands, not those it
  // was asked for, so a page that returns after the list changed (another
  // conversion, account or ledger) is dropped, as on Transactions (w21/116,
  // w21/964). So is one asked for before page one was read again, and only
  // one page is asked for at a time (w23-routine/376).
  const pages = usePageGate(listKey, networkStatus);

  const loadMore = useCallback(
    async (retry = false, limit = ACCOUNT_JOURNAL_PAGE_SIZE) => {
      if (!hasMore || journalLoading || !ledgerId) {
        return;
      }
      if (loadMoreFailed && !retry) return;
      const request = pages.start(items.length);
      if (!request) return;
      setLoadMoreFailedFor(null);
      let listMoved = false;
      try {
        await fetchMore({
          variables: {
            ledgerId,
            query: {
              account,
              limit,
              offset: items.length,
              with_children: true,
              conversion: journalConversion,
            },
          },
          updateQuery: (prev, { fetchMoreResult }) => {
            if (!request.fits(prev?.getLedgerAccountJournal?.items)) {
              return prev;
            }
            if (!fetchMoreResult?.getLedgerAccountJournal) {
              return prev;
            }
            const incoming = fetchMoreResult.getLedgerAccountJournal.items;
            const merged = mergeAccountJournalItems(
              prev.getLedgerAccountJournal.items,
              incoming,
              {
                loaded: prev.getLedgerAccountJournal.total,
                page: fetchMoreResult.getLedgerAccountJournal.total,
              },
            );
            const page = {
              incoming: incoming.length,
              added: merged.length - prev.getLedgerAccountJournal.items.length,
            };
            listMoved = accountJournalPageOverlapped(page);
            setLastJournalPage(page);
            return {
              ...prev,
              getLedgerAccountJournal: {
                ...fetchMoreResult.getLedgerAccountJournal,
                items: merged,
              },
            };
          },
        });
        if (listMoved) {
          setLastJournalPage(null);
          void journalRefetch().catch(() => undefined);
        }
      } catch (err) {
        console.error("Error loading more account entries:", err);
        setLoadMoreFailedFor(listKey);
      } finally {
        request.end();
      }
    },
    [
      pages,
      hasMore,
      journalLoading,
      loadMoreFailed,
      listKey,
      ledgerId,
      account,
      items.length,
      journalConversion,
      fetchMore,
      journalRefetch,
    ],
  );

  // A foreground refresh, a tab's return or a write re-runs page one; the rows
  // the reader had scrolled to stay on screen until they are read again, and
  // a stale paging failure is cleared (w21/526, w23-routine/375). Paging
  // counts `items`; the list renders `shownItems`.
  const { rows: shownItems, forget: forgetDepth } = useLoadedDepth(
    { listKey, rows: items, total, networkStatus },
    (limit) => loadMore(true, limit),
    () => setLoadMoreFailedFor(null),
  );

  const rows = useMemo(
    () =>
      selectAccountJournalRows(
        currency,
        shownItems,
        unitsCurrency
          ? { account, currency: unitsCurrency, heldAtCost }
          : undefined,
      ),
    [currency, shownItems, unitsCurrency, account, heldAtCost],
  );

  // Display rows carry only shaped fields; index the raw items by the same
  // key so a tapped row can hand its full entry to the detail screen.
  const itemsByKey = useMemo(() => {
    const map = new Map<string, AccountJournalItem>();
    const keys = accountJournalItemKeys(shownItems);
    shownItems.forEach((item, index) => map.set(keys[index], item));
    return map;
  }, [shownItems]);

  // The last day is partial while more pages remain (w21/892), counted over
  // the rows shown.
  const morePages = hasMoreAccountJournal(
    shownItems.length,
    total,
    lastJournalPage ?? undefined,
  );
  const sections = useMemo(
    () => groupAccountJournalRowsToSections(rows, currency, locale, morePages),
    [rows, currency, locale, morePages],
  );

  const client = useApolloClient();
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    forgetDepth();
    setLastJournalPage(null);
    try {
      await Promise.all([
        ledgerMetaRefetch(),
        reportRefetch(),
        unitsReportRefetch(),
        byCostReportRefetch(),
        journalRefetch(),
        // The close date the header's "Closed" mark reads.
        refetchNamedQueries(client, ACCOUNT_CLOSE_DATE_QUERIES),
        pricesRefetch(),
        accountsRefetch(),
      ]);
      // Back at the first page: scrolling asks for the next one again (w21/465).
      setLoadMoreFailedFor(null);
    } catch {
      // A failed read keeps the chart and rows under the stale banner, or
      // shows its tile on a first load. The list did not go back to its first
      // page, so a paging failure stays (w23-routine/358).
    } finally {
      setRefreshing(false);
    }
  };

  const renderItem = useCallback(
    ({ item }: { item: AccountJournalRow }) => {
      const entry = itemsByKey.get(item.key)?.entry as
        JournalDirectiveType | undefined;
      const onPress =
        entry && isJournalTransaction(entry)
          ? () => openTransactionDetail(router, entry, ledgerId, account, guest)
          : undefined;
      return (
        <AccountEntryRow
          row={item}
          currency={currency}
          onPress={onPress}
          netWorthSign={netWorthSign}
          today={today}
        />
      );
    },
    [
      currency,
      itemsByKey,
      router,
      ledgerId,
      account,
      guest,
      netWorthSign,
      today,
    ],
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: AccountJournalSection }) => (
      <DateSectionHeader
        displayDate={section.displayDate}
        total={section.totalChange}
      />
    ),
    [],
  );

  const contextFailed = contextState === "failed";
  const chartFailed =
    contextFailed ||
    selectChartFailed({
      unitsCurrency,
      report: { data: reportData, error: reportError },
      unitsReport: { data: unitsReportData, error: unitsReportError },
    });
  // Every read the chart's figure, label and holdings sheet are built from,
  // not just the series it draws: the units and by-cost reports, the prices
  // and the trial balance decide its basis and its notes, and left failed they
  // kept "at cost (no price)" out with no banner to say so (w23-routine/360).
  // The journal beneath failed with the chart when the account never loaded:
  // one Try again recovers the whole screen (w21/577). The tile stays busy
  // until the reads settle.
  const retryChart = useCallback(
    () =>
      Promise.all([
        ledgerMetaRefetch(),
        reportRefetch(),
        unitsReportRefetch(),
        byCostReportRefetch(),
        pricesRefetch(),
        accountsRefetch(),
        journalRefetch(),
      ]).catch(() => undefined),
    [
      ledgerMetaRefetch,
      reportRefetch,
      unitsReportRefetch,
      byCostReportRefetch,
      pricesRefetch,
      accountsRefetch,
      journalRefetch,
    ],
  );
  // The journal's own Try again, for when it failed and the chart did not, so
  // the chart has no tile to tap (w23-routine/354). A failed context empties
  // the list too, so it is read again with it. No pull spinner: it tracks only
  // the user's pull (mobile/AGENTS.md).
  const journalFailed = Boolean(journalError) || contextFailed;
  const retryJournal = () =>
    Promise.all([
      journalRefetch(),
      contextFailed ? ledgerMetaRefetch() : undefined,
    ]);

  const listHeader = useMemo(
    () => (
      <>
        <AccountText
          key={`path-${fontScale}`}
          style={styles.accountPath}
          accessibilityRole="header"
          account={account}
          format={isolateAccountPath}
        />
        {closedMark ? (
          <Text key={`closed-${fontScale}`} style={styles.closedMark}>
            {closedMark}
          </Text>
        ) : null}
        <View style={styles.chartContainer}>
          <BalanceChartCard
            label={chartLabel}
            currency={unitsCurrency ?? currency}
            formatValue={formatChartValue}
            series={balanceSeries}
            balances={chartBalances}
            // Skeleton only on first load: a pull-to-refresh keeps the chart
            // visible under the RefreshControl spinner rather than collapsing
            // it back to a tile.
            loading={
              reportPending ||
              unitsReportPending ||
              valuationPending ||
              accountUndecided ||
              contextState === "loading"
            }
            // Only a first load with nothing to draw is an error card; a failed
            // refresh keeps the chart under the stale banner (w21/239).
            error={chartFailed}
            onRetry={retryChart}
            netWorthSign={netWorthSign}
            // Lots held at cost, not money: a split is no 900% gain (w21/713).
            // A foreign-currency account keeps its percent and its colour
            // (w21/958).
            neutral={isUnitsHeldAtCost(display)}
            onLabelPress={openValuation}
          />
        </View>
        <Text
          key={`transactions-${fontScale}`}
          style={styles.sectionTitle}
          accessibilityRole="header"
        >
          {t("transactions")}
        </Text>
      </>
    ),
    [
      t,
      chartLabel,
      currency,
      unitsCurrency,
      formatChartValue,
      balanceSeries,
      chartBalances,
      reportPending,
      unitsReportPending,
      valuationPending,
      accountUndecided,
      contextState,
      chartFailed,
      retryChart,
      openValuation,
      styles.sectionTitle,
      styles.accountPath,
      styles.closedMark,
      closedMark,
      account,
      netWorthSign,
      fontScale,
    ],
  );

  if (accountUnknown) {
    return (
      <RouteLedgerUnavailable
        title={accountLeafName(account)}
        message={{
          account,
          format: (path) =>
            t("accountDetailUnknown", { account: isolateAccountPath(path) }),
        }}
      />
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <Stack.Screen options={{ title: accountLeafName(account) }} />
      {isShowingStaleDataFromQueries([
        { data: journalData, error: journalError },
        // A refresh that failed over a chart already drawn (w21/239).
        { data: reportData, error: reportError },
        { data: unitsReportData, error: unitsReportError },
      ]) ? (
        <StaleDataBanner />
      ) : null}
      <SectionList
        // A failed refresh keeps the rows already loaded, under the stale
        // banner; only a failed first load has nothing to list (w21/081).
        sections={isInitialLoading || contextFailed ? [] : sections}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        keyExtractor={(item) => item.key}
        ListHeaderComponent={listHeader}
        // flexGrow keeps the empty / error state inside the scrollable content so
        // the whole area — not just the chart header — stays pull-to-refreshable.
        contentContainerStyle={{
          // Capped centered column on iPad; a no-op on phones (w21/m2).
          ...contentColumn,
          paddingBottom: 24,
          flexGrow: 1,
        }}
        alwaysBounceVertical
        showsVerticalScrollIndicator={false}
        indicatorStyle={themeName === "dark" ? "white" : "default"}
        stickySectionHeadersEnabled={false}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.5}
        refreshControl={
          <ThemedRefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        ListEmptyComponent={
          <AccountJournalListEmpty
            loading={isInitialLoading}
            message={journalFailed ? t("journalLoadError") : t("noEntries")}
            onRetry={journalFailed ? retryJournal : undefined}
          />
        }
        ListFooterComponent={
          isLoadingMore ? (
            <View style={styles.footer}>
              <ActivityIndicator color={theme.primary} />
              <Text key={`loading-${fontScale}`} style={styles.footerText}>
                {t("loadingMore")}
              </Text>
            </View>
          ) : loadMoreFailed && hasMore ? (
            <LoadMoreFailed onRetry={() => void loadMore(true)} />
          ) : !hasMore && rows.length > 0 ? (
            <View style={styles.footer}>
              <Text key={`no-more-${fontScale}`} style={styles.footerText}>
                {t("noMoreEntries")}
              </Text>
            </View>
          ) : null
        }
      />
      <ValuationSheet
        valuation={valuationOpen ? details : null}
        ledgerId={ledgerId}
        canWrite={canWrite}
        onClose={() => setValuationOpen(false)}
      />
    </SafeAreaView>
  );
};

/** The first load, for `LedgerGuard`: the path over skeletons. */
const AccountDetailOpening = ({
  account,
}: {
  account: string;
}): JSX.Element => {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  return (
    <LedgerOpening title={accountLeafName(account)}>
      <AccountText
        key={`path-${fontScale}`}
        style={styles.accountPath}
        account={account}
        format={isolateAccountPath}
      />
      <View style={styles.chartContainer}>
        <BalanceChartCard label="" currency="" series={[]} loading />
      </View>
      <Text key={`transactions-${fontScale}`} style={styles.sectionTitle}>
        {t("transactions")}
      </Text>
      <AccountJournalListEmpty loading message="" />
    </LedgerOpening>
  );
};

const AccountDetailRoute = ({
  account,
  ledger,
}: {
  account?: string | string[];
  ledger?: string | string[];
}): JSX.Element => {
  const ledgerId = useLedgerGuard();
  const { t } = useTranslations();
  const target = selectAccountDetailTarget({
    account,
    ledger,
    selectedLedgerId: ledgerId,
  });

  if (target.status !== "ready") {
    // Rendering this instead of querying is what keeps a revived back-stack
    // entry from pairing the old ledger's account with the new ledger's id.
    return (
      <RouteLedgerUnavailable
        title={t("accounts")}
        message={t("accountDetailUnavailable")}
      />
    );
  }
  return <AccountDetailScreenImpl account={target.account} />;
};

export const AccountDetailScreen = (): JSX.Element => {
  // `ledger` binds the entry to the ledger it was opened for; see
  // `select-account-detail-target` for why the ambient selection is not enough.
  const params = useRouteParams<{ account?: string; ledger?: string }>();

  return (
    <LedgerGuard
      opening={<AccountDetailOpening account={params.account ?? ""} />}
    >
      <AccountDetailRoute account={params.account} ledger={params.ledger} />
    </LedgerGuard>
  );
};
