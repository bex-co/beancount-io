import { useParams } from "@tanstack/react-router";
import { RecordedPlacesProvider } from "@/features/reports/components/recorded-places";
import { useQuery } from "@apollo/client/react";
import { GetLedgerTrialBalanceDocument } from "@/graphql/definitions";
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
import { TrialBalanceContent } from "./trial-balance-content";
import { statementPeriodEnd } from "../balance-sheet/utils";
import { useStatementAccounts } from "@/features/reports/lib/use-statement-accounts";
import { useReportConversion } from "@/features/reports/components/use-report-conversion";
import { RefusedConversionAction } from "@/features/reports/components/refused-conversion-action";
import {
  isPendingReportRead,
  selectSettledReportData,
} from "@/features/reports/lib/select-settled-report-data";
import { useUrlView } from "@/common/hooks/use-url-view";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { TRIAL_BALANCE_VIEWS, DEFAULT_VIEW } from "./search";

/**
 * Trial Balance page component
 * Fetches trial balance data and renders TrialBalanceContent, which shows the
 * loading/error/empty state in place of the figures.
 */
export default function TrialBalancePage() {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/trial-balance",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const ledgerFilters = useLedgerSearchParams();
  const {
    primaryCurrency,
    conversionCurrencies,
    ledgerName: ledgerDisplayName,
    ledgerData,
  } = useLedger();
  const [conversion, setConversion] = useReportConversion(
    "/ledger/$ledgerOwner/$ledgerName/trial-balance",
    ledgerId,
    conversionCurrencies,
  );
  // The selected chart is view preference, not scoped to the data: it
  // lives in the URL so editing the shared time/account/filter scope —
  // which unmounts this page at the layout boundary — does not discard it.
  const [selectedTab, setSelectedTab] = useUrlView(
    "/ledger/$ledgerOwner/$ledgerName/trial-balance",
    TRIAL_BALANCE_VIEWS,
    DEFAULT_VIEW,
  );

  const scope = {
    ledgerId,
    account: ledgerFilters.searchParams.account,
    filter: ledgerFilters.searchParams.filter,
    time: ledgerFilters.searchParams.time,
  };
  const report = useQuery(GetLedgerTrialBalanceDocument, {
    variables: { ...scope, conversion },
    fetchPolicy: "cache-first",
  });
  const { data, error, refetch } = report;
  const atCostQuery = useQuery(GetLedgerTrialBalanceDocument, {
    variables: { ...scope, conversion: "at_cost" },
    skip: conversion === "at_cost",
    fetchPolicy: "cache-first",
  });
  const accounts = useStatementAccounts(ledgerId);
  const { failure, retrying, retry } = useQueryRetry(
    accounts.error ?? error,
    accounts.error ? accounts.refetch : refetch,
  );

  const settled = selectSettledReportData(
    isPendingReportRead(report) || accounts.pending,
    data?.getLedgerTrialBalance,
  );

  const invertIncomeLiabilitiesEquity =
    getInvertIncomeLiabilitiesEquity(ledgerData);
  const showZeroBalance = getShowAccountsWithZeroBalance(ledgerData);
  const showZeroTransactions = getShowAccountsWithZeroTransactions(ledgerData);
  const collapsePatterns = getCollapsePatterns(ledgerData);

  // A pending, failed or empty read replaces only the figures: the content,
  // with its heading and toolbar, stays mounted, so the select the reader
  // just used keeps focus (w5/1233).
  const trialBalanceData =
    failure || settled.pending ? undefined : settled.data;
  const renderStatus = (toolbarShown: boolean) =>
    failure ? (
      <ReportErrorState error={failure} onRetry={retry} retrying={retrying}>
        {/* The toolbar's own select is the way out while it shows. */}
        {!toolbarShown && (
          <RefusedConversionAction
            failure={failure}
            value={conversion}
            onValueChange={setConversion}
            currencies={conversionCurrencies}
          />
        )}
      </ReportErrorState>
    ) : settled.pending ? (
      <ReportLoadingState />
    ) : (
      <ReportEmptyState message={t("page.trialBalance.noData")} />
    );

  return (
    <RecordedPlacesProvider ledgerId={ledgerId} conversion={conversion}>
      <TrialBalanceContent
        trialBalanceData={trialBalanceData}
        renderStatus={renderStatus}
        atCostData={
          isPendingReportRead(atCostQuery) || atCostQuery.error
            ? undefined
            : atCostQuery.data?.getLedgerTrialBalance
        }
        primaryCurrency={primaryCurrency}
        conversionCurrencies={conversionCurrencies}
        ledgerDisplayName={ledgerDisplayName ?? ledgerName}
        ledgerOwner={ledgerOwner}
        ledgerNameParam={ledgerName}
        conversion={conversion}
        onConversionChange={setConversion}
        selectedTab={selectedTab}
        onSelectedTabChange={setSelectedTab}
        invertIncomeLiabilitiesEquity={invertIncomeLiabilitiesEquity}
        showZeroBalance={showZeroBalance}
        showZeroTransactions={showZeroTransactions}
        showClosedAccounts={getShowClosedAccounts(ledgerData)}
        accountCloseDates={accounts.accountCloseDates}
        periodEnd={statementPeriodEnd(
          ledgerFilters.searchParams.time,
          ledgerData.favaOptions.fiscalYearEnd,
        )}
        collapsePatterns={collapsePatterns}
      />
    </RecordedPlacesProvider>
  );
}
