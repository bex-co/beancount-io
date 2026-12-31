import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RecordedPlacesProvider } from "@/features/reports/components/recorded-places";
import { useRecordedUnitPlaces } from "@/features/reports/components/recorded-places-context";
import { AccountPath } from "@/common/components/account-name";
import { ClosedAccountMark } from "@/common/components/closed-account-mark";
import { RelatedLinks } from "@/common/components/related-links";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { currencyMinorDigits } from "@/common/lib/format/format-number";
import { useHydrated } from "@/common/hooks/use-hydrated";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useQuery } from "@apollo/client/react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { Tabs, TabsContent } from "@/common/components/ui/tabs";
import { Button } from "@/common/components/ui/button";
import { IntervalSelect } from "@/common/components/interval-select";
import type { ConversionOption } from "@/common/types/chart";
import { ConversionSelect } from "@/common/components/conversion-select";
import { DollarSign, Activity } from "lucide-react";
import {
  GetLedgerAccountDirectivesDocument,
  GetLedgerAccountReportDocument,
  GetLedgerAccountJournalDocument,
  type GetLedgerAccountJournalQuery,
  type GetLedgerAccountJournalQueryVariables,
} from "@/graphql/definitions";
import { DateBalanceChart } from "@/features/reports/income-statement/date-balance-chart";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { clearLedgerFilters } from "@/common/lib/ledger-search-params/clear";
import { useState, useEffect, useId, useMemo, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import { normalizeListSearchOffset } from "@/common/lib/list-search-params";
import { keepListScrollKey } from "@/common/lib/navigation/list-scroll-restoration";
import {
  ACCOUNT_JOURNAL_MAX_OFFSET,
  ACCOUNT_VIEWS,
  DEFAULT_ACCOUNT_VIEW,
} from "./search";
import { useUrlView } from "@/common/hooks/use-url-view";
import { useReportInterval } from "@/common/hooks/use-report-interval";
import {
  isPendingReportRead,
  selectSettledReportData,
} from "@/features/reports/lib/select-settled-report-data";
import { ChartPeriodTable } from "../components/chart-period-table";
import {
  PeriodDataDisclosures,
  usePeriodDataDisclosures,
} from "../components/period-data-disclosures";
import { ResponsiveTabTriggerList } from "@/common/components/responsive-tab-trigger-list";
import { LineChart } from "@/features/reports/balance-sheet/line-chart";
import type { LegendSelection } from "@/features/reports/lib/legend-selection";
import {
  JournalTable,
  type JournalTableItem,
  type JournalTableProps,
} from "@/features/journal/components/journal-table";
import type { JournalDirectiveType } from "@/common/types/journal";
import { JournalFilters } from "@/features/journal/components/journal-filters";
import { useJournalFilterState } from "@/features/journal/hooks/use-journal-filter-state";
import { useJournalMoney } from "@/features/journal/hooks/use-journal-money";
import { JournalPagination } from "@/features/journal/components/journal-pagination";
import {
  PageLoadingState,
  PageErrorState,
  JournalLoadingState,
} from "@/features/journal/components/journal-states";
import {
  ReportEmptyState,
  ReportLoadingIndicator,
  ReportErrorState,
} from "@/common/components/state-components";
import { EntryContextDialog } from "@/features/journal/components/entry-context-dialog";
import { useLedger } from "@/common/providers/ledger-provider";
import { useFiscalYearEnd } from "@/common/hooks/use-fiscal-year-end";
import { createLedgerId } from "@/common/lib/utils/encode";
import {
  isRetryableQueryError,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { useTranslations } from "@/common/hooks/use-translations";
import { getAccountJournalWithChildren } from "@/common/lib/fava-options";
import {
  isPagePending,
  useOptionalRead,
  useReadFailure,
} from "@/common/hooks/use-read-failure";

import { getAccountChartState } from "./lib/account-report-empty";
import { runningBalanceOn } from "./lib/running-balance";
import { dayApart, endSeriesOnDay } from "@/features/reports/lib/reader-day";
import { ledgerAccountRoots } from "@/features/reports/cash-flow/lib/account-roots";
import { useReportConversion } from "@/features/reports/components/use-report-conversion";
import { LongerIntervalAction } from "@/features/reports/components/longer-interval-action";
import { RefusedConversionAction } from "@/features/reports/components/refused-conversion-action";

function JournalWithLedgerScales({
  ledgerId,
  register,
  ...props
}: JournalTableProps &
  Required<Pick<JournalTableProps, "ledgerId" | "register">>) {
  const recordedScales = useRecordedUnitPlaces(ledgerId, true);
  return (
    <JournalTable
      {...props}
      ledgerId={ledgerId}
      register={{ ...register, recordedScales }}
    />
  );
}

/**
 * Account Journal Table component
 * Displays journal entries for a specific account with searchParams and pagination
 */
export function AccountJournalTable({
  ledgerId,
  ledgerOwner,
  ledgerName,
  accountName,
  ledgerFilters,
  conversion,
  onClearFilters,
}: {
  ledgerId: string;
  ledgerOwner: string;
  ledgerName: string;
  accountName: string;
  ledgerFilters: { time?: string; filter?: string; account?: string };
  conversion: ConversionOption;
  onClearFilters?: () => void;
}) {
  const { t } = useTranslations();
  const { ledgerData } = useLedger();
  const withChildren = getAccountJournalWithChildren(ledgerData);
  // Entry-type filters and display toggles, kept for this account the way
  // the Journal keeps its own: a shared time/account/filter change remounts
  // this page, and state held here reverted to the defaults (w4/1000).
  const {
    selectedDirectiveTypes,
    setSelectedDirectiveTypes,
    selectedTransactionSubtypes,
    setSelectedTransactionSubtypes,
    selectedDocumentSubtypes,
    setSelectedDocumentSubtypes,
    selectedCustomSubtypes,
    setSelectedCustomSubtypes,
    showMetadata,
    setShowMetadata,
    showPostings,
    setShowPostings,
    density,
    setDensity,
  } = useJournalFilterState(`accountJournal.${ledgerId}.${accountName}`);
  // The Journal's own rows, each reporting this account's share.
  const money = useJournalMoney(accountName);

  // Pagination lives in the route's validated search params so opening a
  // transaction's source — which unmounts this table — plus browser Back
  // returns to the page that was being read. Page moves replace the history
  // entry, so Back leaves the account rather than walking back through every
  // page visited. Re-coerced here because the router still surfaces raw URL
  // values, so `?offset=-5` or `?offset=abc` must not reach the query.
  const accountSearch = useSearch({
    from: "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
  });
  const navigate = useNavigate({
    from: "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
  });
  const limit = 20;

  // Track filter changes to reset pagination
  const filterKey = useMemo(
    () =>
      JSON.stringify({
        time: ledgerFilters.time,
        filter: ledgerFilters.filter,
        account: ledgerFilters.account,
        directiveTypes: selectedDirectiveTypes,
        transactionSubtypes: selectedTransactionSubtypes,
        documentSubtypes: selectedDocumentSubtypes,
        customSubtypes: selectedCustomSubtypes,
      }),
    [
      ledgerFilters.time,
      ledgerFilters.filter,
      ledgerFilters.account,
      selectedDirectiveTypes,
      selectedTransactionSubtypes,
      selectedDocumentSubtypes,
      selectedCustomSubtypes,
    ],
  );

  const searchOffset =
    normalizeListSearchOffset(
      accountSearch.offset,
      ACCOUNT_JOURNAL_MAX_OFFSET,
    ) ?? 0;
  // A filter change and its offset reset arrive in separate renders; until the
  // reset lands, read the first page rather than the stale position.
  const [appliedFilterKey, setAppliedFilterKey] = useState(filterKey);
  const offset = appliedFilterKey === filterKey ? searchOffset : 0;

  const replaceOffset = (newOffset: number) => {
    void navigate({
      to: ".",
      search: (previous) => ({
        ...previous,
        offset: newOffset > 0 ? newOffset : undefined,
      }),
      replace: true,
      resetScroll: false,
      state: keepListScrollKey,
    });
  };

  const setOffset: Dispatch<SetStateAction<number>> = (value) => {
    replaceOffset(typeof value === "function" ? value(offset) : value);
  };

  // State for entry context dialog
  const [isEntryContextDialogOpen, setIsEntryContextDialogOpen] =
    useState(false);
  const [selectedEntry, setSelectedEntry] =
    useState<JournalDirectiveType | null>(null);
  const entryOpenerRef = useRef<HTMLElement | null>(null);
  const entryFallbackRef = useRef<HTMLDivElement | null>(null);
  const journalStartRef = useRef<HTMLDivElement>(null);

  const journalRead = useQuery<
    GetLedgerAccountJournalQuery,
    GetLedgerAccountJournalQueryVariables
  >(GetLedgerAccountJournalDocument, {
    variables: {
      ledgerId,
      query: {
        account: accountName,
        filterAccount: ledgerFilters.account || undefined,
        conversion: conversion,
        filter: ledgerFilters.filter,
        time: ledgerFilters.time,
        with_children: withChildren,
        limit,
        offset,
        directiveTypes:
          selectedDirectiveTypes.length > 0
            ? selectedDirectiveTypes
            : undefined,
        transactionSubtypes:
          selectedTransactionSubtypes.length > 0
            ? selectedTransactionSubtypes
            : undefined,
        documentSubtypes:
          selectedDocumentSubtypes.length > 0
            ? selectedDocumentSubtypes
            : undefined,
        customSubtypes:
          selectedCustomSubtypes.length > 0
            ? selectedCustomSubtypes
            : undefined,
      },
    },
    fetchPolicy: "cache-and-network",
  });
  const {
    data: journalData,
    loading: journalLoading,
    error: journalError,
    refetch: refetchJournal,
  } = journalRead;
  const noEntries = !journalData?.getLedgerAccountJournal.items?.length;
  const journalPending = isPagePending(journalRead, noEntries);
  const {
    failure: journalFailure,
    retrying: retryingJournal,
    retry: retryJournal,
  } = useReadFailure([journalRead], { empty: noEntries });

  // A genuine filter change starts again at the first page.
  useEffect(() => {
    if (appliedFilterKey === filterKey) return;
    setAppliedFilterKey(filterKey);
    if (searchOffset !== 0) replaceOffset(0);
    // replaceOffset is re-created per render; the guard above runs it once per
    // filter change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedFilterKey, filterKey, searchOffset]);

  const requestedTotal = journalData?.getLedgerAccountJournal.total;
  const paginationScope = JSON.stringify([
    ledgerId,
    accountName,
    conversion,
    withChildren,
    filterKey,
  ]);
  const [paginationSnapshot, setPaginationSnapshot] = useState({
    scope: paginationScope,
    total: 0,
  });
  if (
    !journalLoading &&
    !journalError &&
    typeof requestedTotal === "number" &&
    (paginationSnapshot.scope !== paginationScope ||
      paginationSnapshot.total !== requestedTotal)
  ) {
    setPaginationSnapshot({ scope: paginationScope, total: requestedTotal });
  }
  const paginationTotal =
    paginationSnapshot.scope === paginationScope ? paginationSnapshot.total : 0;

  // A URL may ask for a page past the end (stale link, deleted entries). Once
  // the real total is known, fall back to the last page instead of an empty
  // journal.
  useEffect(() => {
    const known = typeof requestedTotal === "number" ? requestedTotal : 0;
    if (
      journalLoading ||
      journalError ||
      typeof requestedTotal !== "number" ||
      offset === 0 ||
      offset < known
    )
      return;
    replaceOffset(Math.max(0, Math.floor((known - 1) / limit) * limit));
    // replaceOffset is re-created per render; the guard above makes this a
    // one-shot correction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journalLoading, journalError, offset, requestedTotal]);

  // Transform JournalDirectiveType[] to JournalTableItem[]
  const journalTableData: JournalTableItem[] = (
    journalData?.getLedgerAccountJournal.items ?? []
  ).map((item) => {
    return {
      directive: item.entry as unknown as JournalDirectiveType,
      change: item.change as Record<string, string>,
      balance: item.balance as Record<string, string>,
    };
  });

  // A register balance can carry a unit whose postings are on an older page.
  const needsRecordedScales =
    conversion !== "units" &&
    journalTableData.some(({ change, balance }) =>
      Object.keys({ ...change, ...balance }).some(
        (currency) => currencyMinorDigits(currency) === undefined,
      ),
    );
  const register = useMemo(
    () => ({ account: accountName, withChildren, conversion }),
    [accountName, withChildren, conversion],
  );
  const AccountRegister = needsRecordedScales
    ? JournalWithLedgerScales
    : JournalTable;

  const empty = !journalFailure && !journalPending && noEntries;
  const hasLedgerFilters = Boolean(
    ledgerFilters.time || ledgerFilters.account || ledgerFilters.filter,
  );

  return (
    <>
      {/* The Journal's own frame: its filters above, the list flush to the
          card's edges, and the pages below. */}
      <div
        ref={journalStartRef}
        className="border-y bg-muted/20 px-2 py-2 sm:px-3"
      >
        <JournalFilters
          selectedDirectiveTypes={selectedDirectiveTypes}
          onDirectiveTypesChange={setSelectedDirectiveTypes}
          selectedTransactionSubtypes={selectedTransactionSubtypes}
          onTransactionSubtypesChange={setSelectedTransactionSubtypes}
          selectedDocumentSubtypes={selectedDocumentSubtypes}
          onDocumentSubtypesChange={setSelectedDocumentSubtypes}
          selectedCustomSubtypes={selectedCustomSubtypes}
          onCustomSubtypesChange={setSelectedCustomSubtypes}
          showMetadata={showMetadata}
          onShowMetadataChange={setShowMetadata}
          showPostings={showPostings}
          onShowPostingsChange={setShowPostings}
          density={density}
          onDensityChange={setDensity}
        />
      </div>
      {/* While the skeleton is visible, keep the pane's restored position
          instead of letting the browser anchor it to a temporary row. */}
      <div
        ref={entryFallbackRef}
        tabIndex={-1}
        className="outline-none"
        data-disable-scroll-anchoring={journalPending || undefined}
      >
        {journalFailure ? (
          <div className="p-4">
            <ReportErrorState
              error={journalFailure}
              message={
                isRetryableQueryError(journalFailure)
                  ? t("page.accountReport.errorLoadingJournal")
                  : undefined
              }
              onRetry={retryJournal}
              retrying={retryingJournal}
            />
          </div>
        ) : journalPending ? (
          <JournalLoadingState density={density} />
        ) : empty ? (
          <div className="flex items-center justify-center py-12">
            <div className="text-center">
              <Activity className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
              <h2 className="text-lg font-medium text-foreground mb-2">
                {t("page.accountReport.noJournalEntries")}
              </h2>
              <p className="text-muted-foreground">
                {t(
                  hasLedgerFilters
                    ? "journal.noJournalEntriesFound"
                    : "page.accountReport.noJournalEntriesForAccount",
                )}
              </p>
              {onClearFilters && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4 pointer-coarse:h-11"
                  onClick={onClearFilters}
                >
                  {t("component.searchControls.clearAll")}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <AccountRegister
            layout={density === "compact" ? "lines" : "days"}
            money={money}
            register={register}
            data={journalTableData}
            ledgerId={ledgerId}
            showMetadata={showMetadata}
            showPostings={showPostings}
            ledgerOwner={ledgerOwner}
            ledgerName={ledgerName}
            onEntryClick={(entry, opener) => {
              entryOpenerRef.current = opener;
              setSelectedEntry(entry);
              setIsEntryContextDialogOpen(true);
            }}
          />
        )}
      </div>
      <div
        className={
          // Nothing to page through: no strip left under the message.
          empty
            ? "relative flex justify-end [&>div]:mt-0"
            : "relative flex justify-end border-t bg-muted/10 px-3 py-2 [&>div]:mt-0"
        }
      >
        <JournalPagination
          total={paginationTotal}
          limit={limit}
          offset={offset}
          setOffset={setOffset}
          loading={journalLoading}
          resultCount={journalFailure ? 0 : journalTableData.length}
          scopeKey={paginationScope}
          fallbackFocusRef={entryFallbackRef}
          pageStartRef={journalStartRef}
        />
      </div>

      <EntryContextDialog
        open={isEntryContextDialogOpen}
        onOpenChange={setIsEntryContextDialogOpen}
        entry={selectedEntry}
        ledgerId={ledgerId}
        returnFocusRef={entryOpenerRef}
        fallbackFocusRef={entryFallbackRef}
        onSuccess={() => {
          void refetchJournal();
        }}
      />
    </>
  );
}

/**
 * Account Report page component
 * This page shows detailed account information including balance over time
 */
export default function AccountPage({ loadedToday }: { loadedToday?: string }) {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  const today = !hydrated && loadedToday ? loadedToday : todayIsoDate();
  const formatError = useErrorMessage();
  const { ledgerOwner, ledgerName, accountName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const { data: directives } = useOptionalRead(
    useQuery(GetLedgerAccountDirectivesDocument, {
      variables: { ledgerId },
      fetchPolicy: "cache-first",
    }),
  );
  const closedAt = directives?.getLedgerAccountDirectives?.find(
    (item) => item.account === accountName,
  )?.closedAt;
  const { searchParams, setSearchParams } = useLedgerSearchParams();
  const { time, account, filter } = searchParams;
  const hasLedgerFilters = Boolean(time || account || filter);
  const clearReportFilters = hasLedgerFilters
    ? () => clearLedgerFilters(setSearchParams)
    : undefined;
  const emptyReportMessage = t(
    hasLedgerFilters
      ? "page.accountReport.noDataMatchFilters"
      : "page.accountReport.noData",
  );
  // In the URL, not page state: a shared scope edit unmounts this page.
  const [selectedTab, setSelectedTab] = useUrlView(
    "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
    ACCOUNT_VIEWS,
    DEFAULT_ACCOUNT_VIEW,
  );
  const accountBalanceTitleId = useId();
  const changesOverTimeTitleId = useId();
  const tabOptions = [
    { label: t("page.accountReport.accountBalance"), value: "accountBalance" },
    {
      label: t("page.accountReport.changesOverTime"),
      value: "changesOverTime",
    },
  ];
  const {
    primaryCurrency,
    conversionCurrencies,
    ledgerName: ledgerDisplayName,
    ledgerData,
  } = useLedger();
  // In the URL too, so a shared scope edit regroups by the reader\'s choice.
  const [timeInterval, setTimeInterval] = useReportInterval(
    "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
  );
  const fiscalYearEnd = useFiscalYearEnd();
  const [conversion, setConversion] = useReportConversion(
    "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
    ledgerId,
    conversionCurrencies,
  );
  // The units chosen in each chart's legend, held above the pending state
  // that unmounts the charts while a new period reads (w4/m51, w4/1025).
  const [balanceUnits, setBalanceUnits] = useState<LegendSelection>();
  const [changeUnits, setChangeUnits] = useState<LegendSelection>();
  // Each chart's Period data choice, for the same reason (w5/1233).
  const periodData = usePeriodDataDisclosures(
    `${ledgerId}/${accountName}`,
    conversion,
  );

  const reportVariables = {
    accountName: accountName,
    ledgerId: ledgerId,
    interval: timeInterval,
    conversion: conversion,
    time,
    filter,
    account,
  };
  const report = useQuery(GetLedgerAccountReportDocument, {
    variables: reportVariables,
    fetchPolicy: "cache-first",
  });
  const { data, previousData, loading: isLoading } = report;

  const accountReportData =
    data?.getLedgerAccountReport || previousData?.getLedgerAccountReport;

  const day = dayApart({ today, time, interval: timeInterval, fiscalYearEnd });
  // The one day itself, valued at that day's prices, for an account whose
  // balance a window carries over: see `runningBalanceOn`.
  const root = ledgerAccountRoots(ledgerData.options).get(
    accountName.split(":", 1)[0],
  );
  const dayRead = useQuery(GetLedgerAccountReportDocument, {
    variables: { ...reportVariables, time: day },
    skip: !day || (root !== "Assets" && root !== "Liabilities"),
    fetchPolicy: "cache-first",
  });
  const dayData = dayRead.data;
  // Try Again re-reads this report, not the page or its journal: the error
  // and its busy button stay while it runs, another failure hands focus
  // back, and a retry still pending for another account or period keeps no
  // failure for this one (w4/1045).
  const reportRetry = useReadFailure([report], {
    optional: [dayRead],
    scope: JSON.stringify(reportVariables),
  });
  const endedReport = useMemo(() => {
    const read = data?.getLedgerAccountReport;
    if (!read || !day) return read;
    return {
      ...read,
      accountBalanceData: endSeriesOnDay(
        read.accountBalanceData,
        dayData?.getLedgerAccountReport.accountBalanceData.at(-1)?.balance ??
          runningBalanceOn(read.linechartData, day),
        day,
        timeInterval,
        fiscalYearEnd,
      ),
    };
  }, [data, dayData, day, timeInterval, fiscalYearEnd]);

  // Retained data belongs to the conversion and interval that were selected
  // when it arrived. Presenting it under a newly chosen basis relabels real
  // figures — the same reason the other reports withhold it — so the charts
  // read from the settled result only. The pending state is scoped to the
  // chart cards so the selectors stay usable and the journal below keeps its
  // own read, filters and page.
  const settled = selectSettledReportData(
    isPendingReportRead(report),
    endedReport,
  );
  const settledReport = settled.pending ? undefined : settled.data;
  // A long segment can be only a few pixels wider than the phone's heading.
  // Tighter tracking keeps it together while retaining the heading's size.
  const heading = (
    <LedgerPageHeading
      title={
        <AccountPath
          account={accountName}
          className="max-sm:tracking-tighter"
        />
      }
      status={
        closedAt ? (
          <ClosedAccountMark closedAt={closedAt} isClosed={closedAt <= today} />
        ) : undefined
      }
      description={t("common.pageDescription.account", {
        ledgerName: ledgerDisplayName ?? ledgerName,
      })}
    />
  );

  if (reportRetry.failure) {
    // The account stays the page's name above the error (w5/1233).
    return (
      <LedgerPage className="space-y-5 sm:space-y-6">
        {heading}
        <PageErrorState
          title={t("page.accountReport.title")}
          error={reportRetry.failure}
          // A fixed "error loading" subtitle hid the reason. The shared mapper
          // turns a classified failure — an unparseable date in the Time filter,
          // say — into localized correction guidance, and still falls back to a
          // safe generic message for unknown or transport failures.
          subtitle={formatError(reportRetry.failure)}
          onRetry={reportRetry.retry}
          retrying={reportRetry.retrying}
        >
          <LongerIntervalAction
            failure={reportRetry.failure}
            value={timeInterval}
            onValueChange={setTimeInterval}
          />
          <RefusedConversionAction
            failure={reportRetry.failure}
            value={conversion}
            onValueChange={setConversion}
            currencies={conversionCurrencies}
          />
        </PageErrorState>
      </LedgerPage>
    );
  }

  if (isLoading && !accountReportData) {
    return (
      <PageLoadingState
        title={t("page.accountReport.title")}
        subtitle={t("page.accountReport.loading")}
      />
    );
  }

  if (!accountReportData) {
    return (
      <LedgerPage className="space-y-5 sm:space-y-6">
        {heading}
        <ReportEmptyState Icon={Activity} message={emptyReportMessage}>
          {clearReportFilters && (
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:h-11"
              onClick={clearReportFilters}
            >
              {t("component.searchControls.clearAll")}
            </Button>
          )}
        </ReportEmptyState>
      </LedgerPage>
    );
  }

  const chartState = getAccountChartState(settledReport);
  const withinPeriod = chartState === "within-period";
  const zeroInConversion = chartState === "zero-in-conversion";
  const emptyChartMessage = withinPeriod
    ? t("page.accountReport.entriesOffsetWithinPeriod")
    : zeroInConversion
      ? t("page.accountReport.entriesValuedAtZero")
      : emptyReportMessage;
  const emptyChartHint = zeroInConversion
    ? t("page.accountReport.tryConversion", {
        conversion: t(
          conversion === "units"
            ? "component.conversionSelect.atMarketValue"
            : "component.conversionSelect.units",
        ),
      })
    : withinPeriod && timeInterval !== "daily"
      ? t("page.accountReport.tryShorterInterval")
      : undefined;
  const emptyChart = chartState !== "values" && (
    <ReportEmptyState
      Icon={Activity}
      title={
        chartState === "empty"
          ? undefined
          : t("page.accountReport.zeroChartTitle")
      }
      message={emptyChartMessage}
    >
      {emptyChartHint && (
        <p className="text-sm text-muted-foreground sm:text-base">
          {emptyChartHint}
        </p>
      )}
    </ReportEmptyState>
  );

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      {heading}
      {/* Chart Tabs with Improved Layout */}
      <RecordedPlacesProvider ledgerId={ledgerId} conversion={conversion}>
        <PeriodDataDisclosures value={periodData}>
          <Tabs
            defaultValue={selectedTab}
            value={selectedTab}
            onValueChange={setSelectedTab}
            className="w-full flex-col justify-start gap-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ResponsiveTabTriggerList
                selectedTab={selectedTab}
                setSelectedTab={setSelectedTab}
                tabOptions={tabOptions}
              />
              <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
                <IntervalSelect
                  value={timeInterval}
                  onValueChange={setTimeInterval}
                />
                <ConversionSelect
                  value={conversion}
                  onValueChange={setConversion}
                  currencies={conversionCurrencies}
                />
              </div>
            </div>

            <TabsContent value="accountBalance" className="mt-0">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle
                    id={accountBalanceTitleId}
                    className="flex items-center gap-2"
                  >
                    <DollarSign className="h-5 w-5" />
                    {t("page.accountReport.accountBalance")}
                  </CardTitle>
                  <CardDescription>
                    {t("page.accountReport.accountBalanceDescription")}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {settled.pending || !settledReport ? (
                    <ReportLoadingIndicator />
                  ) : emptyChart ? (
                    emptyChart
                  ) : (
                    <>
                      <LineChart
                        data={settledReport.accountBalanceData}
                        interval={timeInterval}
                        primarySeries={primaryCurrency}
                        showMissingAsDash
                        legendSelection={balanceUnits}
                        onLegendSelectionChange={setBalanceUnits}
                      />
                      <ChartPeriodTable
                        data={settledReport.accountBalanceData}
                        interval={timeInterval}
                        fiscalYearEnd={fiscalYearEnd}
                        labelledBy={accountBalanceTitleId}
                      />
                    </>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
            <TabsContent value="changesOverTime" className="mt-0">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle
                    id={changesOverTimeTitleId}
                    className="flex items-center gap-2"
                  >
                    <Activity className="h-5 w-5" />
                    {t("page.accountReport.changesOverTime")}
                  </CardTitle>
                  <CardDescription>
                    {t("page.accountReport.changesOverTimeDescription")}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {settled.pending || !settledReport ? (
                    <ReportLoadingIndicator />
                  ) : emptyChart ? (
                    emptyChart
                  ) : (
                    <>
                      <DateBalanceChart
                        data={settledReport.intervalTotalsData}
                        interval={timeInterval}
                        primarySeries={primaryCurrency}
                        showMissingAsDash
                        legendSelection={changeUnits}
                        onLegendSelectionChange={setChangeUnits}
                      />
                      <ChartPeriodTable
                        data={settledReport.intervalTotalsData}
                        interval={timeInterval}
                        fiscalYearEnd={fiscalYearEnd}
                        labelledBy={changesOverTimeTitleId}
                      />
                    </>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </PeriodDataDisclosures>
      </RecordedPlacesProvider>

      {/* Account Journal: clipped to its corners without becoming a
          scroller, so the list's column and day headings stay pinned as the
          page scrolls. */}
      <Card className="gap-0 overflow-clip py-0">
        <CardHeader className="py-5">
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-5 w-5" />
            {t("page.accountReport.accountJournal")}
          </CardTitle>
          <CardDescription>
            {t("page.accountReport.accountJournalDescription")}{" "}
            <AccountPath account={accountName} />
          </CardDescription>
        </CardHeader>
        <AccountJournalTable
          // Its stored filters are read on mount, per account.
          key={`${ledgerId}/${accountName}`}
          ledgerId={ledgerId}
          ledgerOwner={ledgerOwner}
          ledgerName={ledgerName}
          accountName={accountName}
          ledgerFilters={searchParams}
          conversion={conversion}
          onClearFilters={clearReportFilters}
        />
      </Card>

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.journal"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/journal`,
          },
          {
            label: t("common.relatedLinks.balanceSheet"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/balance-sheet`,
          },
          {
            label: t("common.relatedLinks.trialBalance"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/trial-balance`,
          },
        ]}
      />
    </LedgerPage>
  );
}
