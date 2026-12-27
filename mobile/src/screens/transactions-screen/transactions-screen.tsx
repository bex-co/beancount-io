import { useLoadedDepth, usePageGate } from "@/common/loaded-depth";
import { useApolloClient } from "@apollo/client";
import {
  LEDGER_ERROR_QUERIES,
  refetchNamedQueries,
} from "@/common/apollo/refresh-named-queries";
import { useGuest } from "@/common/guest/guest-context";
import { parseFormatDate } from "@/common/format-util";
import { useToday } from "@/common/hooks/use-today";
import { useLedgerAccess } from "@/common/hooks/use-ledger-access";
import { useLedgerRootNames } from "@/common/hooks/use-ledger-root-names";
import { useTopOnNewSearch } from "@/common/hooks/use-top-on-new-search";
import { useMemo, useCallback, useRef, useState } from "react";
import { CardLoadFailure } from "@/components/card-load-failure";
import { LoadMoreFailed } from "@/components/load-more-failed";
import { useRouter, useScrollToTop } from "expo-router";
import {
  ActivityIndicator,
  SectionList,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { fontSizes, useTheme } from "@/common/theme";
import { contentColumn } from "@/common/content-column";
import { useThemeStyle, useDebouncedValue } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { ColorTheme } from "@/types/theme-props";
import { NetworkStatus, useReactiveVar } from "@apollo/client";
import { useGetLedgerJournalQuery } from "@/generated-graphql/graphql";
import {
  LedgerGuard,
  LedgerOpening,
  useLedgerGuard,
} from "@/components/ledger-guard";
import { ThemedRefreshControl } from "@/components/dashboard-scroll-view";
import { LedgerDrawerHeader, StaleDataBanner } from "@/components";
import { isShowingStaleDataFromQueries } from "@/common/apollo/stale-data";
import { TransactionsHeader } from "./transactions-header";
import { EntryRow } from "./entry-row";
import { DateSectionHeader } from "./date-section-header";
import { TransactionsEmptyState } from "./transactions-empty-state";
import { NoResultsState } from "./no-results-state";
import { TransactionsListSkeleton } from "./transactions-list-skeleton";
import {
  DirectiveType,
  JournalDirectiveType,
  isJournalTransaction,
} from "./types";
import { openTransactionDetail } from "@/screens/transaction-detail-screen/open-transaction-detail";
import {
  JournalSection,
  groupToSections,
} from "./utils/transaction-display-utils";
import {
  searchFilterForLedger,
  searchForLedger,
  type ScopedSearch,
} from "./filters/scoped-search";
import {
  journalListKey,
  journalRowKeys,
  mergeJournalPage,
} from "./utils/merge-journal-page";
import { isAccountFilterRefused } from "./filters/account-filter-refused";
import {
  countActiveFilters,
  selectFiltersForLedger,
  toFilterQuery,
} from "./filters/select-filter-query";
import {
  transactionFiltersVar,
  transactionSearchResetVar,
  transactionSearchVar,
} from "./filters/var";

const PAGE_SIZE = 20;
/** Only transactions live on this tab; Open/Close/Balance/… stay in the journal. */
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
    // Fills the frame when there are no sections (empty / no-results / error), so
    // the whole area stays inside the scrollable content and pull-to-refresh works
    // even with nothing to show.
    listContent: {
      // Capped centered column on iPad; a no-op on phones (w21/m2).
      ...contentColumn,
      flexGrow: 1,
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

const TransactionList = () => {
  const listRef =
    useRef<SectionList<JournalDirectiveType, JournalSection>>(null);
  useScrollToTop(listRef);

  const ledgerId = useLedgerGuard();
  const { canWrite } = useLedgerAccess();
  const router = useRouter();
  const guest = useGuest();
  const styles = useThemeStyle(getStyles);
  const { fontScale } = useWindowDimensions();
  const theme = useTheme().colorTheme;
  const { t, locale } = useTranslations();
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  // Kept with its ledger, so a switch starts with an empty box (w21/114), and
  // with the latest journal link's filters, which empty it too (w21/786).
  // Until something is typed after it, a tag or link chip's search shows
  // (w23-routine/347).
  const searchReset = useReactiveVar(transactionSearchResetVar);
  const openedSearch = useReactiveVar(
    guest?.transactionSearch ?? transactionSearchVar,
  );
  const [scopedSearch, setScopedSearch] = useState<ScopedSearch | null>(null);
  const searchQuery = searchForLedger(
    scopedSearch,
    ledgerId,
    searchReset,
    openedSearch,
  );
  const setSearchQuery = (text: string) =>
    setScopedSearch({ ledgerId, text, reset: searchReset });

  // Search runs server-side through `query.filter`, so it reaches transactions
  // past the first page — but only once typing settles. Quote + escape so
  // ordinary merchant punctuation is a STRING literal, not advanced-filter syntax.
  // The debounced copy carries its ledger too, so the last term typed on the
  // previous ledger is never sent for this one while it settles. A chip's
  // search is sent as its one exact mark (w23-routine/385).
  const debouncedSearch = useDebouncedValue(scopedSearch, 300);
  const search = searchForLedger(
    debouncedSearch,
    ledgerId,
    searchReset,
    openedSearch,
  ).trim();
  const filter = useMemo(
    () =>
      searchFilterForLedger(
        debouncedSearch,
        ledgerId,
        searchReset,
        openedSearch,
      ),
    [debouncedSearch, ledgerId, searchReset, openedSearch],
  );

  // Status / date range / account, picked in the filter modal. Like the search
  // they narrow the query itself, so paging stays consistent with the filter.
  // Resolved against the selected ledger: an account filter picked in another
  // ledger is dropped rather than queried here, where it would match nothing
  // and read as an empty journal.
  const filtersVar = guest?.transactionFilters ?? transactionFiltersVar;
  const scopedFilters = useReactiveVar(filtersVar);
  const filters = useMemo(
    () => selectFiltersForLedger(scopedFilters, ledgerId),
    [scopedFilters, ledgerId],
  );
  // Relative ranges (1M, 3M, YTD) end today, which moves at midnight and on
  // a return to the app; captured once, they hid newer entries (w21/078).
  const today = useToday();
  const roots = useLedgerRootNames();
  const activeFilterCount = countActiveFilters(filters, parseFormatDate(today));
  const filterQuery = useMemo(
    () => toFilterQuery(filters, parseFormatDate(today), roots),
    [filters, today, roots],
  );

  // A link, a tag chip or Filters narrows the list from outside it, wherever it
  // was scrolled to. By what is asked for, not `filterQuery`, which also moves
  // at midnight, and not the settled search, which follows the reader's scroll.
  useTopOnNewSearch(
    JSON.stringify([
      searchFilterForLedger(scopedSearch, ledgerId, searchReset, openedSearch),
      filters,
    ]),
    null,
    () =>
      listRef.current
        ?.getScrollResponder()
        ?.scrollTo({ y: 0, animated: false }),
  );

  const { data, loading, error, refetch, fetchMore, networkStatus } =
    useGetLedgerJournalQuery({
      variables: {
        ledgerId: ledgerId!,
        query: {
          offset: 0,
          limit: PAGE_SIZE,
          directiveTypes: DIRECTIVE_TYPES,
          filter,
          ...filterQuery,
        },
      },
      skip: !ledgerId,
      notifyOnNetworkStatusChange: true,
    });

  const rawTotal = data?.getLedgerJournal.total;
  const total = typeof rawTotal === "number" ? rawTotal : 0;

  // The rows the query holds; paging counts these. The list renders
  // `transactions`, which can hold the reader's rows through a reload.
  const loaded = useMemo(
    () =>
      (data?.getLedgerJournal.data || []) as unknown as JournalDirectiveType[],
    [data?.getLedgerJournal.data],
  );
  const hasMore = loaded.length < total;
  const isLoadingMore = networkStatus === NetworkStatus.fetchMore;

  // The list the query shows; a page asked for another is dropped (w21/116).
  const listKey = journalListKey(ledgerId, { filter, ...filterQuery });

  // The list whose next page failed to load, so a different list starts clean.
  // While set, scrolling to the end does not ask again; Retry does (w21/353).
  const [loadMoreFailedFor, setLoadMoreFailedFor] = useState<string | null>(
    null,
  );
  const loadMoreFailed = loadMoreFailedFor === listKey;

  // One page at a time, merged only after the rows it was asked after; a
  // re-run of page one ends the fetchMore status while a page is still on its
  // way (w23-routine/376).
  const pages = usePageGate(listKey, networkStatus);

  const loadMore = useCallback(
    async (retry = false, limit = PAGE_SIZE) => {
      if (!hasMore || loading || !ledgerId) return;
      if (loadMoreFailed && !retry) return;
      const page = pages.start(loaded.length);
      if (!page) return;
      setLoadMoreFailedFor(null);

      // An entry added elsewhere shifted the pages; reload from the top, where
      // it now sits (w21/035).
      let listMoved = false;
      try {
        await fetchMore({
          variables: {
            ledgerId,
            query: {
              offset: loaded.length,
              limit,
              directiveTypes: DIRECTIVE_TYPES,
              filter,
              ...filterQuery,
            },
          },
          updateQuery: (prev, { fetchMoreResult }) => {
            // Requested for a list no longer shown (w21/116), or after rows
            // a re-run of page one has since replaced (w23-routine/376).
            if (!page.fits(prev?.getLedgerJournal?.data)) return prev;
            if (!fetchMoreResult?.getLedgerJournal?.data) return prev;
            const { data, overlapped } = mergeJournalPage(
              prev.getLedgerJournal.data || [],
              fetchMoreResult.getLedgerJournal.data,
              {
                loaded: prev.getLedgerJournal.total,
                page: fetchMoreResult.getLedgerJournal.total,
              },
            );
            listMoved = overlapped;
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
        if (listMoved) void refetch().catch(() => undefined);
      } catch (err) {
        console.error("Error loading more transactions:", err);
        setLoadMoreFailedFor(listKey);
      } finally {
        page.end();
      }
    },
    [
      pages,
      hasMore,
      loading,
      loadMoreFailed,
      listKey,
      ledgerId,
      loaded.length,
      fetchMore,
      refetch,
      filter,
      filterQuery,
    ],
  );

  // A foreground refresh, a tab's return or a write re-runs page one; the rows
  // the reader had scrolled to stay on screen until they are read again, and
  // a stale paging failure is cleared (w21/526, w23-routine/375).
  const { rows: transactions, forget: forgetDepth } = useLoadedDepth(
    { listKey, rows: loaded, total, networkStatus },
    (limit) => loadMore(true, limit),
    () => setLoadMoreFailedFor(null),
  );

  const sections = useMemo(
    () => groupToSections(transactions, "", locale),
    [transactions, locale],
  );
  const rowKeys = useMemo(() => journalRowKeys(transactions), [transactions]);

  const client = useApolloClient();
  const onRefresh = async () => {
    try {
      setIsRefreshing(true);
      forgetDepth();
      // The bell's errors follow the pull without holding up the list (w21/839).
      void refetchNamedQueries(client, LEDGER_ERROR_QUERIES);
      await refetch();
      // The list is back at its first page: the next page failed on the old one
      // and is asked for again by scrolling (w21/465).
      setLoadMoreFailedFor(null);
    } catch {
      // The rows stay under the stale banner, or the list shows its tile on a
      // first load. Nothing is logged: a dev build raised the log as a LogBox
      // error over a failure the screen already reports (w23-routine/358).
    } finally {
      setIsRefreshing(false);
    }
  };
  // Try again on a failed first load reads page one again, as the pull does,
  // but leaves the pull spinner alone: the tile shows its own progress
  // (mobile/AGENTS.md; w23-routine/354).
  const retryFirstLoad = async () => {
    await refetch();
    setLoadMoreFailedFor(null);
  };
  // Only the refused filter goes; the other filters and the search stay.
  const clearAccountFilter = () =>
    filtersVar({ ledgerId, filters: { ...filters, account: undefined } });

  const handleEntryPress = useCallback(
    (entry: JournalDirectiveType) => {
      // The query is pinned to transactions, so this guard only ever rejects a
      // surprise from the server — there is no detail screen for other kinds.
      if (!isJournalTransaction(entry)) return;
      openTransactionDetail(router, entry, ledgerId, undefined, guest);
    },
    [router, ledgerId, guest],
  );

  const handleOpenFilters = useCallback(() => {
    router.push({
      pathname: guest
        ? "/examples/transaction-filters"
        : "/(app)/transaction-filters",
    });
  }, [router, guest]);

  // The save re-reads this list itself (w23-routine/400).
  const handleQuickAdd = useCallback(() => {
    router.navigate({ pathname: "/add-transaction" });
  }, [router]);

  const renderSectionHeader = ({ section }: { section: JournalSection }) => (
    <DateSectionHeader displayDate={section.displayDate} />
  );

  const renderItem = ({ item }: { item: JournalDirectiveType }) => (
    <EntryRow
      entry={item}
      onPress={() => handleEntryPress(item)}
      upcomingAfter={today}
      accountFilter={filters.account}
    />
  );

  const isInitialLoading = loading && !transactions.length;
  // A failed refresh keeps the rows already loaded, under the stale banner;
  // only a failure with nothing to list replaces them (w21/081).
  const loadFailed = Boolean(error) && transactions.length === 0;
  const showStale = isShowingStaleDataFromQueries([{ data, error }]);
  const isBlank = !loading && !loadFailed && sections.length === 0;
  const isNarrowed = !!search || activeFilterCount > 0;
  // A ledger with no transactions gets the welcome copy even when it holds
  // other directives — this tab only ever shows transactions.
  const showEmptyState = isBlank && !isNarrowed;
  const showNoResults = isBlank && isNarrowed;

  return (
    <View style={styles.container}>
      <LedgerDrawerHeader
        title={t("transactions")}
        action={
          canWrite && {
            accessibilityLabel: t("quickAdd"),
            onPress: handleQuickAdd,
            icon: <Ionicons name="add" size={26} color={theme.black90} />,
          }
        }
      />
      {showStale ? <StaleDataBanner /> : null}
      <SectionList
        ref={listRef}
        // The tab stays mounted across a ledger switch, and the native offset
        // stayed with it: another ledger opened mid-journal with its search
        // field above the screen. Only a switch starts at the top; a refresh
        // or a lost connection keeps the reader's place (w23-routine/434).
        key={ledgerId}
        ListHeaderComponent={
          <TransactionsHeader
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onOpenFilters={handleOpenFilters}
            activeFilterCount={activeFilterCount}
          />
        }
        style={styles.list}
        contentContainerStyle={styles.listContent}
        contentInsetAdjustmentBehavior="automatic"
        alwaysBounceVertical
        sections={isInitialLoading ? [] : sections}
        extraData={filters.account}
        renderSectionHeader={renderSectionHeader}
        renderItem={renderItem}
        // Unique per row: identical twins share a hash (w21/419).
        keyExtractor={(item) => rowKeys.get(item) ?? item.entry_hash}
        stickySectionHeadersEnabled={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <ThemedRefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
          />
        }
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.5}
        removeClippedSubviews={true}
        maxToRenderPerBatch={10}
        updateCellsBatchingPeriod={50}
        windowSize={10}
        ListEmptyComponent={
          isInitialLoading ? (
            TransactionsListSkeleton
          ) : loadFailed ? (
            // The message with Try again under it, leading at the top of the
            // list as on Accounts and Merchants. The list has no inset, so the
            // tile keeps its gutter (w23-routine/354). An account filter the
            // server refuses can only fail again, so the button clears it
            // instead. The filter is not quoted: it is a link's text, and the
            // Filters sheet shows it (w23-routine/571).
            isAccountFilterRefused(error) ? (
              <CardLoadFailure
                message={t("transactionsAccountFilterRefused")}
                retryLabel={t("clearAccountFilter")}
                onRetry={clearAccountFilter}
              />
            ) : (
              <CardLoadFailure
                message={t("transactionsLoadError")}
                onRetry={retryFirstLoad}
              />
            )
          ) : showEmptyState ? (
            <TransactionsEmptyState
              onAddTransaction={canWrite ? handleQuickAdd : undefined}
            />
          ) : showNoResults ? (
            NoResultsState
          ) : undefined
        }
        ListFooterComponent={
          isLoadingMore ? (
            <View style={styles.loadingFooter}>
              <ActivityIndicator color={theme.primary} />
              <Text
                key={`loading-${fontScale}`}
                style={styles.loadingFooterText}
              >
                {t("loadingMore")}
              </Text>
            </View>
          ) : loadMoreFailed && hasMore ? (
            <LoadMoreFailed onRetry={() => void loadMore(true)} />
          ) : !hasMore && transactions.length > 0 ? (
            <View style={styles.loadingFooter}>
              <Text
                key={`no-more-${fontScale}`}
                style={styles.loadingFooterText}
              >
                {t("noMoreEntries")}
              </Text>
            </View>
          ) : null
        }
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
};

export const TransactionsScreen = () => {
  const { t } = useTranslations();
  return (
    <LedgerGuard
      opening={
        <LedgerOpening tab title={t("transactions")}>
          <TransactionsHeader
            searchQuery=""
            onSearchChange={() => undefined}
            onOpenFilters={() => undefined}
            activeFilterCount={0}
          />
          <TransactionsListSkeleton />
        </LedgerOpening>
      }
    >
      <TransactionList />
    </LedgerGuard>
  );
};
