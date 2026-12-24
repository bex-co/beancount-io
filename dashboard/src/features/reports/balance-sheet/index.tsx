import { useParams } from "@tanstack/react-router";
import { RecordedPlacesProvider } from "@/features/reports/components/recorded-places";
import { useQuery } from "@apollo/client/react";
import {
  GetLedgerBalanceSheetDocument,
  GetLedgerBalanceSheetOnDayDocument,
} from "@/graphql/definitions";
import { useMemo, useState } from "react";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { useHydrated } from "@/common/hooks/use-hydrated";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { useLedger } from "@/common/providers/ledger-provider";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  ReportLoadingState,
  ReportErrorState,
  ReportEmptyState,
} from "@/common/components/state-components";
import {
  getShowAccountsWithZeroBalance,
  getShowAccountsWithZeroTransactions,
  getInvertIncomeLiabilitiesEquity,
  getCollapsePatterns,
  getShowClosedAccounts,
} from "@/common/lib/fava-options";
import { BalanceSheetContent } from "./balance-sheet-content";
import { statementPeriodEnd } from "./utils";
import { useStatementAccounts } from "@/features/reports/lib/use-statement-accounts";
import { useReportConversion } from "@/features/reports/components/use-report-conversion";
import { LongerIntervalAction } from "@/features/reports/components/longer-interval-action";
import { RefusedConversionAction } from "@/features/reports/components/refused-conversion-action";
import {
  isPendingReportRead,
  selectSettledReportData,
} from "@/features/reports/lib/select-settled-report-data";
import { dayApart, endSeriesOnDay } from "@/features/reports/lib/reader-day";
import {
  PeriodDataDisclosures,
  usePeriodDataDisclosures,
} from "@/features/reports/components/period-data-disclosures";
import { useUrlView } from "@/common/hooks/use-url-view";
import { useReportInterval } from "@/common/hooks/use-report-interval";
import type { LegendSelection } from "../lib/legend-selection";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { BALANCE_SHEET_VIEWS, DEFAULT_VIEW } from "./search";

/**
 * Balance Sheet page component
 * Fetches balance sheet data and renders BalanceSheetContent, which shows the
 * loading/error/empty state in place of the figures.
 */
export default function LedgerBalanceSheetPage({
  loadedToday,
}: {
  /** The reader's day the route loaded with, which hydration renders too. */
  loadedToday?: string;
}) {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/balance-sheet",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const {
    ledgerName: ledgerDisplayName,
    primaryCurrency,
    conversionCurrencies,
    ledgerData,
  } = useLedger();
  const ledgerFilters = useLedgerSearchParams();
  const reportingEntityTitle = (ledgerData.options.title ?? "").trim();
  // In the URL too, so a shared scope edit regroups by the reader\'s choice.
  const [timeInterval, setTimeInterval] = useReportInterval(
    "/ledger/$ledgerOwner/$ledgerName/balance-sheet",
  );
  const [conversion, setConversion] = useReportConversion(
    "/ledger/$ledgerOwner/$ledgerName/balance-sheet",
    ledgerId,
    conversionCurrencies,
  );
  // The selected chart is view preference, not scoped to the data: it
  // lives in the URL so editing the shared time/account/filter scope —
  // which unmounts this page at the layout boundary — does not discard it.
  const [selectedTab, setSelectedTab] = useUrlView(
    "/ledger/$ledgerOwner/$ledgerName/balance-sheet",
    BALANCE_SHEET_VIEWS,
    DEFAULT_VIEW,
  );
  // The units chosen in each chart's legend, owned here for the same reason:
  // regrouping the period unmounts the charts while it reads (w4/m51).
  const [unitSelections, setUnitSelections] = useState<
    Partial<Record<string, LegendSelection>>
  >({});
  // Each chart's Period data choice, for the same reason (w5/1233).
  const periodData = usePeriodDataDisclosures(ledgerId, conversion);

  const report = useQuery(GetLedgerBalanceSheetDocument, {
    variables: {
      ledgerId: ledgerId,
      conversion,
      account: ledgerFilters.searchParams.account,
      filter: ledgerFilters.searchParams.filter,
      time: ledgerFilters.searchParams.time,
      interval: timeInterval,
    },
    fetchPolicy: "cache-first",
  });
  const { data, error, refetch } = report;
  const fiscalYearEnd = ledgerData.favaOptions.fiscalYearEnd;
  const hydrated = useHydrated();
  const day = dayApart({
    today: !hydrated && loadedToday ? loadedToday : todayIsoDate(),
    time: ledgerFilters.searchParams.time,
    interval: timeInterval,
    fiscalYearEnd,
  });
  const { data: dayData, refetch: refetchDay } = useQuery(
    GetLedgerBalanceSheetOnDayDocument,
    {
      variables: {
        ledgerId,
        conversion,
        account: ledgerFilters.searchParams.account,
        filter: ledgerFilters.searchParams.filter,
        day: day ?? "",
      },
      skip: !day,
      fetchPolicy: "cache-first",
    },
  );
  const accounts = useStatementAccounts(ledgerId);
  const { failure, retrying, retry } = useQueryRetry(
    accounts.error ?? error,
    accounts.error
      ? accounts.refetch
      : () => {
          if (day) void refetchDay().catch(() => undefined);
          return refetch();
        },
  );

  // Until the day's own read lands, or if it fails, the charts keep the
  // points the server sent.
  const sheet = useMemo(() => {
    const read = data?.getLedgerBalanceSheet;
    const onDay = dayData?.getLedgerBalanceSheet;
    if (!read || !onDay || !day) return read;
    const endOnDay = (
      name: "netWorthData" | "assetsData" | "liabilitiesData" | "equityData",
    ) =>
      endSeriesOnDay(
        read[name],
        onDay[name].at(-1)?.balance,
        day,
        timeInterval,
        fiscalYearEnd,
      );
    return {
      ...read,
      netWorthData: endOnDay("netWorthData"),
      assetsData: endOnDay("assetsData"),
      liabilitiesData: endOnDay("liabilitiesData"),
      equityData: endOnDay("equityData"),
    };
  }, [data, dayData, day, timeInterval, fiscalYearEnd]);
  const settled = selectSettledReportData(
    isPendingReportRead(report) || accounts.pending,
    sheet,
  );
  const periodEnd = statementPeriodEnd(
    ledgerFilters.searchParams.time,
    fiscalYearEnd,
  );

  // A pending, failed or empty read replaces only the figures: the content,
  // with its heading and toolbar, stays mounted, so the select the reader
  // just used keeps focus (w5/1233).
  const balanceSheetData =
    failure || settled.pending ? undefined : settled.data;
  const renderStatus = (toolbarShown: boolean) =>
    failure ? (
      <ReportErrorState error={failure} onRetry={retry} retrying={retrying}>
        {/* The toolbar's own selects are the way out while it shows. */}
        {!toolbarShown && (
          <>
            <LongerIntervalAction
              failure={failure}
              value={timeInterval}
              onValueChange={setTimeInterval}
            />
            <RefusedConversionAction
              failure={failure}
              value={conversion}
              onValueChange={setConversion}
              currencies={conversionCurrencies}
            />
          </>
        )}
      </ReportErrorState>
    ) : settled.pending ? (
      <ReportLoadingState />
    ) : (
      <ReportEmptyState message={t("page.balanceSheet.noData")} />
    );

  return (
    <RecordedPlacesProvider ledgerId={ledgerId} conversion={conversion}>
      <PeriodDataDisclosures value={periodData}>
        <BalanceSheetContent
          balanceSheetData={balanceSheetData}
          renderStatus={renderStatus}
          primaryCurrency={primaryCurrency}
          conversionCurrencies={conversionCurrencies}
          reportingEntityName={
            reportingEntityTitle || ledgerDisplayName || ledgerName
          }
          reportingEntitySource={
            reportingEntityTitle ? "ledger_title" : "ledger_name"
          }
          ledgerDisplayName={ledgerDisplayName ?? ledgerName}
          ledgerOwner={ledgerOwner}
          ledgerNameParam={ledgerName}
          conversion={conversion}
          onConversionChange={setConversion}
          selectedTab={selectedTab}
          onSelectedTabChange={setSelectedTab}
          timeInterval={timeInterval}
          onTimeIntervalChange={setTimeInterval}
          unitSelections={unitSelections}
          onUnitSelectionChange={(view, selected) =>
            setUnitSelections((previous) => ({ ...previous, [view]: selected }))
          }
          invertIncomeLiabilitiesEquity={getInvertIncomeLiabilitiesEquity(
            ledgerData,
          )}
          showZeroBalance={getShowAccountsWithZeroBalance(ledgerData)}
          showZeroTransactions={getShowAccountsWithZeroTransactions(ledgerData)}
          showClosedAccounts={getShowClosedAccounts(ledgerData)}
          accountCloseDates={accounts.accountCloseDates}
          periodEnd={periodEnd}
          collapsePatterns={getCollapsePatterns(ledgerData)}
          filters={ledgerFilters.searchParams}
          fiscalYearEnd={fiscalYearEnd}
          exportReady
        />
      </PeriodDataDisclosures>
    </RecordedPlacesProvider>
  );
}
