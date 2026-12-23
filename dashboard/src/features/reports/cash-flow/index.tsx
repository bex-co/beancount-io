import { useMemo, useState } from "react";
import { RecordedPlacesProvider } from "@/features/reports/components/recorded-places";
import { ArrowLeftRight } from "lucide-react";
import { useParams } from "@tanstack/react-router";
import { useQuery } from "@apollo/client/react";
import {
  GetLedgerCashFlowAccountsDocument,
  GetLedgerCashFlowDocument,
  type GetLedgerCashFlowQuery,
  type SerializableTreeNode,
} from "@/graphql/definitions";
import { useLedger } from "@/common/providers/ledger-provider";
import type { JournalDirectiveType } from "@/common/types/journal";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { clearLedgerFilters } from "@/common/lib/ledger-search-params/clear";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  ReportLoadingState,
  ReportErrorState,
  ReportEmptyState,
} from "@/common/components/state-components";
import {
  getCollapsePatterns,
  getShowClosedAccounts,
} from "@/common/lib/fava-options";
import {
  buildCashFlowStatement,
  cashAccountMembership,
  CashFlowReconciliationError,
  collectCashAccounts,
  toAccountMetaMap,
} from "./lib/model";
import { cashActivityFilter } from "./lib/cash-eligibility";
import { pricedTransactionsOf } from "./lib/priced-transactions";
import { usePricedJournal } from "./use-priced-journal";
import { mergeIntervalAccountChanges } from "./lib/merge-intervals";
import { joinCashAccountStatus } from "./lib/cash-account-status";
import { CashFlowContent } from "./cash-flow-content";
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
import { CASH_FLOW_VIEWS, DEFAULT_VIEW } from "./search";
import {
  cashFlowRootVariables,
  ledgerAccountRoots,
  ledgerConversionsAccount,
} from "./lib/account-roots";
import { CASH_FLOW_ROLE_META_KEY } from "./lib/role-resolver";
import { CASH_ACCOUNT_NAMES } from "./config";
import { CASH_FLOW_ROLES_DOC_PATH } from "./constants";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { DocLink } from "@/common/components/doc-link";
import { Button } from "@/common/components/ui/button";
import { docsUrl } from "@/common/lib/docs-url";
import type { LegendSelection } from "../lib/legend-selection";

/** As many priced exchanges as `bea report cash-flow` names in its refusal. */
const PRICED_EXCHANGES_NAMED = 5;

type PagedStatementRead = {
  scope: string;
  report: GetLedgerCashFlowQuery;
  rows: NonNullable<ReturnType<typeof usePricedJournal>["rows"]>;
};

/**
 * Cash Flow page component
 * Fetches interval totals across the five roots plus the closing assets
 * hierarchy, builds the cash flow statement, and renders CashFlowContent,
 * which shows the loading/error/empty state in place of the figures.
 */
export default function LedgerCashFlowPage() {
  const { t, i18n } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/cash-flow",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const {
    ledgerName: ledgerDisplayName,
    ledgerData,
    primaryCurrency,
    conversionCurrencies,
  } = useLedger();
  const { searchParams, setSearchParams } = useLedgerSearchParams();
  const { time, account, filter } = searchParams;
  const hasLedgerFilters = Boolean(time || account || filter);
  const reportingEntityTitle = (ledgerData.options.title ?? "").trim();
  // In the URL too, so a shared scope edit regroups by the reader\'s choice.
  const [timeInterval, setTimeInterval] = useReportInterval(
    "/ledger/$ledgerOwner/$ledgerName/cash-flow",
  );
  const [conversion, setConversion] = useReportConversion(
    "/ledger/$ledgerOwner/$ledgerName/cash-flow",
    ledgerId,
    conversionCurrencies,
  );
  // The selected chart is view preference, not scoped to the data: it
  // lives in the URL so editing the shared time/account/filter scope —
  // which unmounts this page at the layout boundary — does not discard it.
  const [selectedTab, setSelectedTab] = useUrlView(
    "/ledger/$ledgerOwner/$ledgerName/cash-flow",
    CASH_FLOW_VIEWS,
    DEFAULT_VIEW,
  );
  // The units chosen in each chart's legend, owned here for the same reason:
  // regrouping the period unmounts the charts while it reads (w4/1024).
  const [unitSelections, setUnitSelections] = useState<
    Partial<Record<string, LegendSelection>>
  >({});
  // Each chart's Period data choice, for the same reason (w5/1233).
  const periodData = usePeriodDataDisclosures(ledgerId, conversion);

  const roots = useMemo(
    () => ledgerAccountRoots(ledgerData.options),
    [ledgerData.options],
  );
  const conversionsAccount = ledgerConversionsAccount(ledgerData.options);
  // Cash membership first, from every account the ledger defines: only a
  // transaction that posts to cash is cash activity (w4/m56). Until it is
  // known the activity read waits, rather than reading every transaction.
  const accounts = useQuery(GetLedgerCashFlowAccountsDocument, {
    variables: { ledgerId },
    fetchPolicy: "cache-first",
  });
  const directives = accounts.data?.getLedgerAccountDirectives;
  const accountMeta = useMemo(
    () => toAccountMetaMap(directives ?? []),
    [directives],
  );
  const cashAccounts = useMemo(
    () => cashAccountMembership(accountMeta, roots),
    [accountMeta, roots],
  );
  const activityFilter = useMemo(
    () => directives && cashActivityFilter(filter, cashAccounts),
    [directives, cashAccounts, filter],
  );
  const membershipPending = activityFilter === undefined;

  const report = useQuery(GetLedgerCashFlowDocument, {
    variables: {
      ledgerId: ledgerId,
      conversion,
      account,
      filter,
      // Never sent as "": the read is skipped until membership is known.
      activityFilter: activityFilter ?? "",
      time,
      interval: timeInterval,
      ...cashFlowRootVariables(ledgerData.options),
    },
    skip: membershipPending,
    fetchPolicy: "cache-first",
  });
  const { data, error, refetch } = report;
  // At cost, the period's priced transactions: a priced purchase reads at
  // its weight and a priced exchange of cash is named, as `bea` reads them
  // (w5/1521). Other conversions value every amount themselves.
  const priced = usePricedJournal({
    ledgerId,
    time,
    account,
    activityFilter: activityFilter ?? "",
    skip: membershipPending || conversion !== "at_cost",
  });
  const readError = accounts.error ?? error ?? priced.error;
  const readScope = JSON.stringify([
    ledgerId,
    time,
    account,
    filter,
    timeInterval,
    conversion,
  ]);
  const { failure, retrying, retry } = useQueryRetry(
    readError,
    () =>
      Promise.all([
        accounts.error && accounts.refetch(),
        error && refetch(),
        priced.error && priced.refetch(),
      ]),
    readScope,
  );

  // Keep both halves of the last complete paged read together during refresh.
  // Using new totals with the previous priced rows can falsely refuse a report.
  const [previousPaged, setPreviousPaged] = useState<PagedStatementRead>();
  const sameScope =
    previousPaged?.scope === readScope ? previousPaged : undefined;
  const rows = priced.rows;
  const refreshing = report.loading || priced.pending;
  const pricedRefreshError = !accounts.error && !error && priced.error;
  const retained =
    sameScope && (refreshing || pricedRefreshError) ? sameScope : undefined;
  if (!refreshing && !readError && data && rows) {
    if (
      priced.paged &&
      (sameScope?.report !== data || sameScope.rows !== rows)
    ) {
      setPreviousPaged({ scope: readScope, report: data, rows });
    } else if (!priced.paged && sameScope) {
      setPreviousPaged(undefined);
    }
  }
  useRefreshFailedToast(retained && pricedRefreshError, retry);
  const visibleFailure =
    retained && !accounts.error && !error ? undefined : failure;

  // A skipped read reports no loading, so unknown membership is pending too.
  const settled = selectSettledReportData(
    !retained &&
      (isPendingReportRead(report) || membershipPending || priced.pending),
    retained?.report ?? data,
  );

  const cashFlowData =
    settled.pending || (!retained && priced.error) ? undefined : settled.data;
  const pricedRows = retained?.rows ?? rows;
  const pricedTransactions = useMemo(
    () =>
      pricedRows &&
      pricedTransactionsOf(pricedRows as unknown as JournalDirectiveType[]),
    [pricedRows],
  );

  const closingCashAccounts = useMemo(
    () =>
      cashFlowData
        ? [
            cashFlowData.getLedgerBalanceSheet.assetsHierarchyData,
            // Declared cash counts under any of the five roots (w5/1057):
            // the balance sheet serves the three stock-root hierarchies, so
            // the closing cash set reads all three. Membership never crosses
            // roots (depths resolve within one account path), so one
            // collection per hierarchy concatenates cleanly.
            cashFlowData.getLedgerBalanceSheet.liabilitiesHierarchyData,
            cashFlowData.getLedgerBalanceSheet.equityHierarchyData,
          ].flatMap((hierarchy) =>
            hierarchy
              ? collectCashAccounts(
                  hierarchy as SerializableTreeNode,
                  accountMeta,
                  roots,
                )
              : [],
          )
        : [],
    [cashFlowData, accountMeta, roots],
  );

  const { statement, reconciliationError } = useMemo(() => {
    if (!cashFlowData) return { statement: null, reconciliationError: null };
    const intervals = mergeIntervalAccountChanges(
      cashFlowData.incomeIntervals,
      cashFlowData.expenseIntervals,
      cashFlowData.assetIntervals,
      cashFlowData.liabilityIntervals,
      cashFlowData.equityIntervals,
    );
    try {
      return {
        statement: buildCashFlowStatement({
          intervals,
          closingCashAccounts,
          primaryCurrency,
          accountMeta,
          roots,
          conversionsAccount,
          pricedTransactions,
        }),
        reconciliationError: null,
      };
    } catch (error) {
      if (!(error instanceof CashFlowReconciliationError)) throw error;
      return { statement: null, reconciliationError: error };
    }
  }, [
    cashFlowData,
    closingCashAccounts,
    primaryCurrency,
    accountMeta,
    roots,
    conversionsAccount,
    pricedTransactions,
  ]);

  const cashAccountRows = useMemo(
    () =>
      joinCashAccountStatus(
        closingCashAccounts,
        directives ?? [],
        statement?.invalidRoleValues ?? [],
      ),
    [closingCashAccounts, directives, statement],
  );

  const empty =
    !statement ||
    (statement.rows.length === 0 &&
      Object.keys(statement.closing).length === 0);
  // A pending, failed, unreconciled or empty read replaces only the figures:
  // the content, with its heading and toolbar, stays mounted, so the select
  // the reader just used keeps focus (w5/1233).
  const settledStatement =
    visibleFailure || settled.pending || reconciliationError || empty
      ? undefined
      : (statement ?? undefined);
  const reconciliationMessage = (
    exchanges: CashFlowReconciliationError["exchanges"],
  ) => {
    // A priced exchange of cash is named, as `bea report cash-flow` names it
    // (w5/1521).
    if (exchanges.length > 0) {
      const named = exchanges
        .slice(0, PRICED_EXCHANGES_NAMED)
        .map(({ date, description }) =>
          description ? `${date} (${description})` : date,
        );
      return t("page.cashFlow.pricedExchangeDescription", {
        exchanges: new Intl.ListFormat(i18n.language).format(named),
      });
    }
    // Suggesting At Cost when it is already selected sent readers in a
    // circle (w0/022).
    return conversion === "at_cost"
      ? t("page.cashFlow.reconciliationDescriptionAtCost")
      : t("page.cashFlow.reconciliationDescription", {
          atCost: t("component.conversionSelect.atCost"),
        });
  };
  const renderStatus = (toolbarShown: boolean) => {
    if (visibleFailure) {
      return (
        <ReportErrorState
          error={visibleFailure}
          onRetry={retry}
          retrying={retrying}
        >
          {/* The toolbar's own selects are the way out while it shows. */}
          {!toolbarShown && (
            <>
              <LongerIntervalAction
                failure={visibleFailure}
                value={timeInterval}
                onValueChange={setTimeInterval}
              />
              <RefusedConversionAction
                failure={visibleFailure}
                value={conversion}
                onValueChange={setConversion}
                currencies={conversionCurrencies}
              />
            </>
          )}
        </ReportErrorState>
      );
    }
    if (settled.pending) return <ReportLoadingState />;
    if (reconciliationError) {
      return (
        <ReportErrorState
          title={t("page.cashFlow.reconciliationTitle")}
          message={reconciliationMessage(reconciliationError.exchanges)}
        />
      );
    }
    // Accounts but no cash among them: no transaction is cash activity, so
    // the statement is empty though money moved. Say why, not "no data".
    if (directives?.length && cashAccounts.length === 0) {
      return (
        <NoCashAccountsState
          assetsRoot={cashFlowRootVariables(ledgerData.options).assetsRoot}
        />
      );
    }
    return (
      <ReportEmptyState
        Icon={ArrowLeftRight}
        message={t(
          hasLedgerFilters
            ? "page.cashFlow.noDataMatchFilters"
            : "page.cashFlow.noData",
        )}
      >
        {hasLedgerFilters && (
          <Button
            variant="outline"
            size="sm"
            className="pointer-coarse:h-11"
            onClick={() => clearLedgerFilters(setSearchParams)}
          >
            {t("component.searchControls.clearAll")}
          </Button>
        )}
      </ReportEmptyState>
    );
  };

  return (
    <RecordedPlacesProvider ledgerId={ledgerId} conversion={conversion}>
      <PeriodDataDisclosures value={periodData}>
        <CashFlowContent
          statement={settledStatement}
          renderStatus={renderStatus}
          closingCashAccounts={closingCashAccounts}
          cashAccountRows={cashAccountRows}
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
          showClosedAccounts={getShowClosedAccounts(ledgerData)}
          conversion={conversion}
          onConversionChange={setConversion}
          timeInterval={timeInterval}
          onTimeIntervalChange={setTimeInterval}
          selectedTab={selectedTab}
          onSelectedTabChange={setSelectedTab}
          unitSelections={unitSelections}
          onUnitSelectionChange={(view, selected) =>
            setUnitSelections((previous) => ({ ...previous, [view]: selected }))
          }
          filters={searchParams}
          fiscalYearEnd={ledgerData.favaOptions.fiscalYearEnd}
          collapsePatterns={getCollapsePatterns(ledgerData)}
          exportReady
        />
      </PeriodDataDisclosures>
    </RecordedPlacesProvider>
  );
}

/**
 * The empty state for a ledger none of whose accounts counts as cash: it
 * names the rule and the declaration that fixes it (w1/321), as
 * `bea report cash-flow` does (w1/319).
 */
function NoCashAccountsState({ assetsRoot }: { assetsRoot: string }) {
  const { t, i18n } = useTranslations();
  const names = new Intl.ListFormat(i18n.language, {
    type: "disjunction",
  }).format(CASH_ACCOUNT_NAMES);
  const role = `${CASH_FLOW_ROLE_META_KEY}: "cash"`;
  return (
    <ReportEmptyState
      Icon={ArrowLeftRight}
      title={t("page.cashFlow.noCashAccountsTitle")}
      message={t("page.cashFlow.noCashAccounts", {
        assets: assetsRoot,
        names,
        role,
      })}
    >
      <DocLink href={docsUrl(i18n.language, CASH_FLOW_ROLES_DOC_PATH)}>
        {t("page.cashFlow.classificationDocLink")}
      </DocLink>
    </ReportEmptyState>
  );
}
