import { useState } from "react";
import { RecordedPlacesProvider } from "@/features/reports/components/recorded-places";
import { TrendingUp } from "lucide-react";
import { useParams } from "@tanstack/react-router";
import { useQuery } from "@apollo/client/react";
import { GetLedgerIncomeStatementDocument } from "@/graphql/definitions";
import { useLedger } from "@/common/providers/ledger-provider";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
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
import { IncomeStatementContent } from "./income-statement-content";
import { statementPeriodEnd } from "../balance-sheet/utils";
import { useStatementAccounts } from "@/features/reports/lib/use-statement-accounts";
import { useReportConversion } from "@/features/reports/components/use-report-conversion";
import { LongerIntervalAction } from "@/features/reports/components/longer-interval-action";
import { RefusedConversionAction } from "@/features/reports/components/refused-conversion-action";
import {
  isPendingReportRead,
  selectSettledReportData,
} from "@/features/reports/lib/select-settled-report-data";
import {
  PeriodDataDisclosures,
  usePeriodDataDisclosures,
} from "@/features/reports/components/period-data-disclosures";
import { useUrlView } from "@/common/hooks/use-url-view";
import { useReportInterval } from "@/common/hooks/use-report-interval";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import type { LegendSelection } from "../lib/legend-selection";
import {
  CHART_MODES,
  DEFAULT_CHART_MODE,
  DEFAULT_VIEW,
  INCOME_STATEMENT_VIEWS,
} from "./search";

/**
 * Income Statement page component
 * Fetches income statement data and renders IncomeStatementContent, which
 * shows the loading/error/empty state in place of the figures.
 */
export default function LedgerIncomeStatementPage() {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/income-statement",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const {
    ledgerName: ledgerDisplayName,
    ledgerData,
    primaryCurrency,
    conversionCurrencies,
  } = useLedger();
  const ledgerFilters = useLedgerSearchParams();
  const reportingEntityTitle = (ledgerData.options.title ?? "").trim();
  // In the URL too, so a shared scope edit regroups by the reader\'s choice.
  const [timeInterval, setTimeInterval] = useReportInterval(
    "/ledger/$ledgerOwner/$ledgerName/income-statement",
  );
  const [conversion, setConversion] = useReportConversion(
    "/ledger/$ledgerOwner/$ledgerName/income-statement",
    ledgerId,
    conversionCurrencies,
  );
  // The selected chart is view preference, not scoped to the data: it
  // lives in the URL so editing the shared time/account/filter scope —
  // which unmounts this page at the layout boundary — does not discard it.
  const [selectedTab, setSelectedTab] = useUrlView(
    "/ledger/$ledgerOwner/$ledgerName/income-statement",
    INCOME_STATEMENT_VIEWS,
    DEFAULT_VIEW,
  );
  // The bar mode is the same kind of preference, so it lives there too
  // (w4/998).
  const [chartMode, setChartMode] = useUrlView(
    "/ledger/$ledgerOwner/$ledgerName/income-statement",
    CHART_MODES,
    DEFAULT_CHART_MODE,
    "mode",
  );
  // The units chosen in each chart's legend, owned here for the same reason:
  // regrouping the period unmounts the charts while it reads (w4/1025).
  const [unitSelections, setUnitSelections] = useState<
    Partial<Record<string, LegendSelection>>
  >({});
  // Each chart's Period data choice, for the same reason (w5/1233).
  const periodData = usePeriodDataDisclosures(ledgerId, conversion);

  const report = useQuery(GetLedgerIncomeStatementDocument, {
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
  const accounts = useStatementAccounts(ledgerId);
  const { failure, retrying, retry } = useQueryRetry(
    accounts.error ?? error,
    accounts.error ? accounts.refetch : refetch,
  );

  const settled = selectSettledReportData(
    isPendingReportRead(report) || accounts.pending,
    data?.getLedgerIncomeStatement,
  );
  const fiscalYearEnd = ledgerData.favaOptions.fiscalYearEnd;
  const periodEnd = statementPeriodEnd(
    ledgerFilters.searchParams.time,
    fiscalYearEnd,
  );

  const invertIncomeLiabilitiesEquity =
    getInvertIncomeLiabilitiesEquity(ledgerData);
  const showZeroBalance = getShowAccountsWithZeroBalance(ledgerData);
  const showZeroTransactions = getShowAccountsWithZeroTransactions(ledgerData);
  const collapsePatterns = getCollapsePatterns(ledgerData);

  // A pending, failed or empty read replaces only the figures: the content,
  // with its heading and toolbar, stays mounted, so the select the reader
  // just used keeps focus (w5/1233).
  const incomeStatementData =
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
      <ReportEmptyState
        Icon={TrendingUp}
        message={t("page.incomeStatement.noData")}
      />
    );

  return (
    <RecordedPlacesProvider ledgerId={ledgerId} conversion={conversion}>
      <PeriodDataDisclosures value={periodData}>
        <IncomeStatementContent
          incomeStatementData={incomeStatementData}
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
          chartMode={chartMode}
          onChartModeChange={setChartMode}
          unitSelections={unitSelections}
          onUnitSelectionChange={(view, selected) =>
            setUnitSelections((previous) => ({ ...previous, [view]: selected }))
          }
          timeInterval={timeInterval}
          onTimeIntervalChange={setTimeInterval}
          invertIncomeLiabilitiesEquity={invertIncomeLiabilitiesEquity}
          showZeroBalance={showZeroBalance}
          showZeroTransactions={showZeroTransactions}
          showClosedAccounts={getShowClosedAccounts(ledgerData)}
          accountCloseDates={accounts.accountCloseDates}
          periodEnd={periodEnd}
          collapsePatterns={collapsePatterns}
          filters={ledgerFilters.searchParams}
          fiscalYearEnd={fiscalYearEnd}
          exportReady
        />
      </PeriodDataDisclosures>
    </RecordedPlacesProvider>
  );
}
