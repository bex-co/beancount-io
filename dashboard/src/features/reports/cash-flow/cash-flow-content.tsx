import { useId, useMemo, useState, type ReactNode } from "react";
import { useRecordedPlaces } from "@/features/reports/components/recorded-places-context";
import { ClientOnly } from "@tanstack/react-router";
import { DollarSign, Layers } from "lucide-react";
import { DocLink } from "@/common/components/doc-link";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import { Tabs, TabsContent } from "@/common/components/ui/tabs";
import { ResponsiveTabTriggerList } from "@/common/components/responsive-tab-trigger-list";
import { ConversionSelect } from "@/common/components/conversion-select";
import { IntervalSelect } from "@/common/components/interval-select";
import {
  ChartsToggleButton,
  CollapsibleChartsSection,
} from "../components/collapsible-charts-section";
import { useChartsVisibility } from "../components/use-charts-visibility";
import { StatementDetailsGrid } from "../components/statement-details-grid";
import { useTranslations } from "@/common/hooks/use-translations";
import { docsUrl } from "@/common/lib/docs-url";
import { sortUsdFirst } from "@/common/lib/utils/sort";
import { cn } from "@/common/lib/utils/utils";
import type { ChartInterval, ConversionOption } from "@/common/types/chart";
import type { LedgerSearchParams } from "@/common/providers/ledger-search-params-provider/context";
import { formatStatementAmount } from "../export/amount";
import { StatementExportMenu } from "../export/statement-export-menu";
import {
  buildCashFlowDocument,
  type ReportingEntitySource,
} from "../export/model";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import type { LegendSelection } from "../lib/legend-selection";
import { ActivityBreakdownChart, NetCashFlowChart } from "./cash-flow-charts";
import { CashAccountStatusPanel } from "./cash-account-status-panel";
import { CASH_FLOW_ROLES_DOC_PATH } from "./constants";
import { HierarchyListCard } from "../balance-sheet/hierarchy-list-card";
import type { HierarchyListNode } from "../balance-sheet/hierarchy-list-types";
import { statementPeriodEnd } from "../balance-sheet/utils";
import { cashFlowSummaryLabelKey } from "../export/presentation";
import {
  isClosedZeroBalance,
  type CashAccountStatusRow,
} from "./lib/cash-account-status";
import {
  buildActivityForest,
  buildCashAccountForest,
} from "./lib/statement-tree";
import {
  CASH_FLOW_ACTIVITIES,
  type CashAccountSnapshot,
  type CashFlowActivity,
  type CashFlowStatement,
} from "./lib/model";

const activityListMessages = {
  operating: {
    title: "page.reports.operatingListTitle",
    description: "page.reports.operatingListDescription",
  },
  investing: {
    title: "page.reports.investingListTitle",
    description: "page.reports.investingListDescription",
  },
  financing: {
    title: "page.reports.financingListTitle",
    description: "page.reports.financingListDescription",
  },
} as const;

interface CashFlowContentProps {
  /**
   * The settled statement, or undefined while its read is pending, failed,
   * did not reconcile or came back empty. The heading and toolbar stay
   * mounted either way, so the select the reader just used keeps focus, and
   * `renderStatus` takes the figures' place (w5/1233).
   */
  statement: CashFlowStatement | undefined;
  /**
   * What stands in for the figures without a `statement`. Told whether the
   * toolbar shows (it hides with the charts), so a refusal can offer its own
   * way out only when the toolbar's selects are out of reach.
   */
  renderStatus?: (toolbarShown: boolean) => ReactNode;
  /** Closing cash & equivalents snapshots — the bottom-line card's account rows. */
  closingCashAccounts: CashAccountSnapshot[];
  cashAccountRows: CashAccountStatusRow[];
  primaryCurrency: string;
  /**
   * Every currency the conversion selector offers, in ledger order. Defaults
   * to the primary alone, matching the single-currency selector of old.
   */
  conversionCurrencies?: readonly string[];
  reportingEntityName: string;
  reportingEntitySource: ReportingEntitySource;
  ledgerDisplayName: string;
  ledgerOwner: string;
  ledgerNameParam: string;
  /** fava showClosedAccounts option: closed accounts show until toggled. */
  showClosedAccounts: boolean;
  conversion: ConversionOption;
  onConversionChange: (value: ConversionOption) => void;
  timeInterval: ChartInterval;
  onTimeIntervalChange: (value: ChartInterval) => void;
  /**
   * Owned by the page, which keeps it in the URL through a scope edit that
   * remounts this component, so the reader's chart stays selected.
   */
  selectedTab: string;
  onSelectedTabChange: (value: string) => void;
  /**
   * The units chosen in each chart's legend, by view. Page-owned for the
   * same reason as the selected chart: a regrouped period keeps them
   * (w4/1024).
   */
  unitSelections: Partial<Record<string, LegendSelection>>;
  onUnitSelectionChange: (view: string, selected: LegendSelection) => void;
  filters: LedgerSearchParams;
  fiscalYearEnd: FiscalYearEnd;
  collapsePatterns: string[];
  exportReady?: boolean;
}

/** Every currency's statement amount, primary currency first. */
export function StatementAmounts({
  amounts,
  primaryCurrency,
  locale,
  conversion,
  className,
}: {
  amounts: Record<string, string>;
  primaryCurrency: string;
  locale: string;
  conversion?: ConversionOption;
  className?: string;
}) {
  const currencies = sortUsdFirst(Object.keys(amounts), primaryCurrency);
  return (
    <div className={cn("text-right tabular-nums whitespace-nowrap", className)}>
      {currencies.map((currency) => (
        <div key={currency}>
          {formatStatementAmount(
            amounts[currency],
            locale,
            currency,
            conversion,
          )}{" "}
          {currency}
        </div>
      ))}
    </div>
  );
}

export function CashFlowContent({
  statement,
  renderStatus,
  closingCashAccounts,
  cashAccountRows,
  primaryCurrency,
  conversionCurrencies = [primaryCurrency],
  reportingEntityName,
  reportingEntitySource,
  ledgerDisplayName,
  ledgerOwner,
  ledgerNameParam,
  showClosedAccounts,
  conversion,
  onConversionChange,
  timeInterval,
  onTimeIntervalChange,
  selectedTab,
  onSelectedTabChange,
  unitSelections,
  onUnitSelectionChange,
  filters,
  fiscalYearEnd,
  collapsePatterns,
  exportReady = true,
}: CashFlowContentProps) {
  const { t, i18n } = useTranslations();
  const chartTitleId = useId();
  const unitsOf = (view: string) => ({
    legendSelection: unitSelections[view],
    onLegendSelectionChange: (selected: LegendSelection) =>
      onUnitSelectionChange(view, selected),
  });
  const activityTitles: Record<CashFlowActivity, string> = {
    operating: t("page.cashFlow.operating"),
    investing: t("page.cashFlow.investing"),
    financing: t("page.cashFlow.financing"),
  };
  const tabOptions = [
    { label: t("page.cashFlow.netCashFlow"), value: "netCashFlow" },
    { label: t("page.cashFlow.byActivity"), value: "byActivity" },
  ];
  const { chartsVisible, toggleChartsVisible, chartsSectionId } =
    useChartsVisibility("cashFlow");

  // The page reads them; the export never refetches.
  const recordedPlaces = useRecordedPlaces();
  const exportDocument =
    statement &&
    buildCashFlowDocument({
      title: t("common.cashFlow"),
      reportingEntity: reportingEntityName,
      reportingEntitySource,
      ledgerName: ledgerDisplayName,
      primaryCurrency,
      conversion,
      recordedPlaces,
      interval: timeInterval,
      filters,
      reportDates: statement.intervals.map((point) => point.date),
      fiscalYearEnd,
      statement,
      labels: {
        ...activityTitles,
        rounding: t(cashFlowSummaryLabelKey("rounding")),
        net_change: t("page.cashFlow.netChangeInCash"),
        openingCash: t("page.cashFlow.openingCash"),
        closingCash: t("page.cashFlow.closingCash"),
      },
    });

  const activityForests = useMemo(
    () =>
      statement &&
      (Object.fromEntries(
        CASH_FLOW_ACTIVITIES.map((activity) => [
          activity,
          buildActivityForest(
            statement.rows.filter((row) => row.activity === activity),
            primaryCurrency,
          ),
        ]),
      ) as Record<CashFlowActivity, HierarchyListNode[]>),
    [statement, primaryCurrency],
  );
  // The panel's toggle decides for the Net change card too, so both list the
  // same cash accounts: a closed one that ended empty shows in neither until
  // the reader reveals it (w5/1267).
  const [showClosedOverride, setShowClosedOverride] = useState<boolean | null>(
    null,
  );
  const showClosed = showClosedOverride ?? showClosedAccounts;
  const periodEnd = statementPeriodEnd(filters.time, fiscalYearEnd);
  const cashAccountForest = useMemo(() => {
    const hidden = new Set(
      showClosed
        ? []
        : cashAccountRows
            .filter((row) => isClosedZeroBalance(row, periodEnd))
            .map((row) => row.account),
    );
    return buildCashAccountForest(
      closingCashAccounts.filter((snapshot) => !hidden.has(snapshot.account)),
      primaryCurrency,
    );
  }, [
    closingCashAccounts,
    cashAccountRows,
    showClosed,
    primaryCurrency,
    periodEnd,
  ]);
  const hasRounding =
    statement !== undefined && Object.keys(statement.rounding).length > 0;

  const activitySection = (
    activity: CashFlowActivity,
    settled: CashFlowStatement,
    forests: Record<CashFlowActivity, HierarchyListNode[]>,
  ) => (
    <HierarchyListCard
      data={forests[activity]}
      branchTable={activity}
      title={t(activityListMessages[activity].title)}
      description={t(activityListMessages[activity].description, {
        ledgerName: ledgerDisplayName,
      })}
      primaryCurrency={primaryCurrency}
      conversion={conversion}
      collapsePatterns={collapsePatterns}
      summaryRows={[
        {
          label: t(cashFlowSummaryLabelKey(`net_cash_${activity}`)),
          balance: settled.totals[activity],
          bold: true,
        },
      ]}
    />
  );

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("common.cashFlow")}
        description={
          <>
            {t("common.pageDescription.cashFlow", {
              ledgerName: ledgerDisplayName,
            })}{" "}
            <DocLink href={docsUrl(i18n.language, CASH_FLOW_ROLES_DOC_PATH)}>
              {t("page.cashFlow.classificationDocLink")}
            </DocLink>
          </>
        }
        actions={
          <ClientOnly
            fallback={
              <div
                className="flex h-8 w-60 shrink-0 items-center gap-2"
                aria-hidden="true"
              />
            }
          >
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {exportDocument && (
                <StatementExportMenu
                  document={exportDocument}
                  ready={exportReady}
                />
              )}
              <ChartsToggleButton
                chartsVisible={chartsVisible}
                onToggle={toggleChartsVisible}
                chartsSectionId={chartsSectionId}
              />
            </div>
          </ClientOnly>
        }
      />

      {/* Collapsible Chart Section */}
      <CollapsibleChartsSection
        id={chartsSectionId}
        chartsVisible={chartsVisible}
      >
        <div
          className={cn(
            "overflow-clip rounded-xl border bg-card p-4 shadow-sm sm:p-5",
            statement && "min-h-[380px]",
          )}
        >
          <Tabs
            value={selectedTab}
            onValueChange={onSelectedTabChange}
            className="w-full flex-col justify-start gap-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ResponsiveTabTriggerList
                selectedTab={selectedTab}
                setSelectedTab={onSelectedTabChange}
                tabOptions={tabOptions}
              />
              <ClientOnly
                fallback={
                  <div
                    className="flex h-8 w-64 max-w-full items-center gap-2"
                    aria-hidden="true"
                  />
                }
              >
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  <IntervalSelect
                    value={timeInterval}
                    onValueChange={onTimeIntervalChange}
                  />
                  <ConversionSelect
                    value={conversion}
                    onValueChange={onConversionChange}
                    currencies={conversionCurrencies}
                  />
                </div>
              </ClientOnly>
            </div>
            {statement && (
              <>
                <TabsContent value="netCashFlow" className="mt-0 space-y-3">
                  <div>
                    <h2
                      id={`${chartTitleId}-netCashFlow`}
                      className="text-base font-semibold tracking-tight flex items-center gap-2"
                    >
                      <DollarSign className="h-4 w-4 text-muted-foreground" />
                      {t("page.cashFlow.netCashFlow")}
                    </h2>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      {t("page.cashFlow.netCashFlowDescription", {
                        ledgerName: ledgerDisplayName,
                      })}
                    </p>
                  </div>
                  <NetCashFlowChart
                    labelledBy={`${chartTitleId}-netCashFlow`}
                    data={statement.intervals}
                    interval={timeInterval}
                    primarySeries={primaryCurrency}
                    {...unitsOf("netCashFlow")}
                  />
                </TabsContent>
                <TabsContent value="byActivity" className="mt-0 space-y-3">
                  <div>
                    <h2
                      id={`${chartTitleId}-byActivity`}
                      className="text-base font-semibold tracking-tight flex items-center gap-2"
                    >
                      <Layers className="h-4 w-4 text-muted-foreground" />
                      {t("page.cashFlow.byActivity")}
                    </h2>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      {t("page.cashFlow.byActivityDescription", {
                        ledgerName: ledgerDisplayName,
                      })}
                    </p>
                  </div>
                  <ActivityBreakdownChart
                    labelledBy={`${chartTitleId}-byActivity`}
                    data={statement.intervals}
                    interval={timeInterval}
                    primarySeries={primaryCurrency}
                    {...unitsOf("byActivity")}
                  />
                </TabsContent>
              </>
            )}
          </Tabs>
        </div>
      </CollapsibleChartsSection>

      {statement && activityForests ? (
        <>
          <StatementDetailsGrid
            primary={activitySection("operating", statement, activityForests)}
            secondary={
              <>
                {activitySection("investing", statement, activityForests)}
                {activitySection("financing", statement, activityForests)}
              </>
            }
            summary={
              <HierarchyListCard
                data={cashAccountForest}
                branchTable="closing-cash"
                title={t("page.cashFlow.netChangeInCash")}
                description={
                  hasRounding
                    ? t("page.cashFlow.netChangeWithRoundingDescription", {
                        ledgerName: ledgerDisplayName,
                      })
                    : t("page.cashFlow.netChangeDescription", {
                        ledgerName: ledgerDisplayName,
                      })
                }
                primaryCurrency={primaryCurrency}
                conversion={conversion}
                collapsePatterns={collapsePatterns}
                // Account rows show closing balances, so their total (period end)
                // comes first; then period start and the net change they explain.
                // The rounding residual, when there is one, is what the three
                // activity totals leave of that net change (w5/1258).
                summaryRows={[
                  {
                    label: t(cashFlowSummaryLabelKey("closing_cash")),
                    balance: statement.closing,
                  },
                  {
                    label: t(cashFlowSummaryLabelKey("opening_cash")),
                    balance: statement.opening,
                  },
                  {
                    label: t(cashFlowSummaryLabelKey("net_change")),
                    balance: statement.netChange,
                    bold: true,
                  },
                  ...(hasRounding
                    ? [
                        {
                          label: t(cashFlowSummaryLabelKey("rounding")),
                          balance: statement.rounding,
                        },
                      ]
                    : []),
                ]}
              />
            }
          />

          <CashAccountStatusPanel
            rows={cashAccountRows}
            periodEnd={periodEnd}
            primaryCurrency={primaryCurrency}
            conversion={conversion}
            showClosed={showClosed}
            onShowClosedChange={setShowClosedOverride}
          />
        </>
      ) : (
        renderStatus?.(chartsVisible)
      )}

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.overview"),
            to: `/ledger/${ledgerOwner}/${ledgerNameParam}`,
          },
          {
            label: t("common.relatedLinks.incomeStatement"),
            to: `/ledger/${ledgerOwner}/${ledgerNameParam}/income-statement`,
          },
          {
            label: t("common.relatedLinks.balanceSheet"),
            to: `/ledger/${ledgerOwner}/${ledgerNameParam}/balance-sheet`,
          },
          {
            label: t("common.relatedLinks.trialBalance"),
            to: `/ledger/${ledgerOwner}/${ledgerNameParam}/trial-balance`,
          },
        ]}
      />
    </LedgerPage>
  );
}
