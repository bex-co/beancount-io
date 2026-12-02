import { useId, useMemo } from "react";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import { ClientOnly } from "@tanstack/react-router";
import { Tabs, TabsContent } from "@/common/components/ui/tabs";
import { TrendingUp, TrendingDown, DollarSign } from "lucide-react";
import type {
  GetLedgerIncomeStatementQuery,
  SerializableTreeNode,
} from "@/graphql/definitions";
import { DateBalanceChart } from "@/features/reports/income-statement/date-balance-chart";
import {
  ChartsToggleButton,
  CollapsibleChartsSection,
} from "../components/collapsible-charts-section";
import { useChartsVisibility } from "../components/use-charts-visibility";
import type { ChartInterval, ConversionOption } from "@/common/types/chart";
import { ResponsiveTabTriggerList } from "@/common/components/responsive-tab-trigger-list";
import { IntervalSelect } from "@/common/components/interval-select";
import { ConversionSelect } from "@/common/components/conversion-select";
import { useTranslations } from "@/common/hooks/use-translations";
import { sortUsdFirst } from "@/common/lib/utils/sort";
import { HierarchyVisualizationCard } from "../balance-sheet/hierarchy-visualization-card";
import { HierarchyListCard } from "../balance-sheet/hierarchy-list-card";
import { filterAccountHierarchy } from "../balance-sheet/utils";
import { ChartModeSelect, type ChartMode } from "./chart-mode-select";
import type { LedgerSearchParams } from "@/common/providers/ledger-search-params-provider/context";
import { StatementExportMenu } from "../export/statement-export-menu";
import {
  buildProfitAndLossDocument,
  sumBalanceRecords,
  type ReportingEntitySource,
} from "../export/model";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import type { LegendSelection } from "../lib/legend-selection";

interface IncomeStatementContentProps {
  incomeStatementData: GetLedgerIncomeStatementQuery["getLedgerIncomeStatement"];
  primaryCurrency: string;
  /**
   * Every currency the conversion selector offers, in ledger order. Defaults
   * to the primary alone, matching the single-currency selector of old.
   */
  operatingCurrencies?: readonly string[];
  reportingEntityName: string;
  reportingEntitySource: ReportingEntitySource;
  ledgerDisplayName: string;
  ledgerOwner: string;
  ledgerNameParam: string;
  conversion: ConversionOption;
  timeInterval: ChartInterval;
  invertIncomeLiabilitiesEquity: boolean;
  showZeroBalance: boolean;
  showZeroTransactions: boolean;
  showClosedAccounts: boolean;
  closedAccountNames: Set<string>;
  collapsePatterns: string[];
  onConversionChange: (value: ConversionOption) => void;
  /**
   * Owned by the page, which outlives the pending read that replaces this
   * component, so changing an interval or conversion regroups the selected
   * chart instead of resetting which chart the reader is looking at.
   */
  selectedTab: string;
  onSelectedTabChange: (value: string) => void;
  /** Page-owned for the same reason as selectedTab. */
  chartMode: ChartMode;
  onChartModeChange: (value: ChartMode) => void;
  /**
   * The units chosen in each chart's legend, by view. Page-owned for the
   * same reason as selectedTab: a regrouped period keeps them (w4/1025).
   */
  unitSelections: Partial<Record<string, LegendSelection>>;
  onUnitSelectionChange: (view: string, selected: LegendSelection) => void;
  onTimeIntervalChange: (value: ChartInterval) => void;
  filters: LedgerSearchParams;
  fiscalYearEnd: FiscalYearEnd;
  exportReady?: boolean;
}

export function IncomeStatementContent({
  incomeStatementData,
  primaryCurrency,
  operatingCurrencies = [primaryCurrency],
  reportingEntityName,
  reportingEntitySource,
  ledgerDisplayName,
  ledgerOwner,
  ledgerNameParam,
  conversion,
  timeInterval,
  invertIncomeLiabilitiesEquity,
  showZeroBalance,
  showZeroTransactions,
  showClosedAccounts,
  closedAccountNames,
  collapsePatterns,
  onConversionChange,
  selectedTab,
  onSelectedTabChange,
  chartMode,
  onChartModeChange,
  unitSelections,
  onUnitSelectionChange,
  onTimeIntervalChange,
  filters,
  fiscalYearEnd,
  exportReady = true,
}: IncomeStatementContentProps) {
  const { t } = useTranslations();
  const chartTitleId = useId();
  const unitsOf = (view: string) => ({
    legendSelection: unitSelections[view],
    onLegendSelectionChange: (selected: LegendSelection) =>
      onUnitSelectionChange(view, selected),
  });
  const tabOptions = [
    { label: t("common.netProfit"), value: "netProfit" },
    { label: t("common.income"), value: "income" },
    { label: t("common.expenses"), value: "expenses" },
    {
      label: t("page.incomeStatement.incomeBreakdown"),
      value: "incomeBreakdown",
    },
    {
      label: t("page.incomeStatement.expensesBreakdown"),
      value: "expensesBreakdown",
    },
  ];
  const { chartsVisible, toggleChartsVisible, chartsSectionId } =
    useChartsVisibility("incomeStatement");

  // Calculate totals using decimal strings so large and fractional accounting
  // values never pass through IEEE-754 arithmetic.
  const totalNetProfit = useMemo(() => {
    return sumBalanceRecords(
      incomeStatementData.netProfitData.map((item) => item.balance),
    );
  }, [incomeStatementData]);

  // Sort currencies with primary currency first
  const sortedCurrencies = useMemo(() => {
    return sortUsdFirst(Object.keys(totalNetProfit), primaryCurrency);
  }, [totalNetProfit, primaryCurrency]);

  // Aggregate only — never a synthetic account tree node (those become
  // drill-down links to nonexistent accounts). Same summaryRows path Cash Flow uses.
  const netProfitSummaryRows = useMemo(() => {
    if (sortedCurrencies.length === 0) {
      return null;
    }
    return [
      {
        label: t("common.netProfit"),
        balance: totalNetProfit as Record<string, unknown>,
        bold: true as const,
      },
    ];
  }, [sortedCurrencies.length, t, totalNetProfit]);

  const hierarchyFilterOptions = useMemo(
    () => ({
      showZeroBalance,
      showZeroTransactions,
      showClosedAccounts,
      closedAccountNames,
    }),
    [
      showZeroBalance,
      showZeroTransactions,
      showClosedAccounts,
      closedAccountNames,
    ],
  );

  const incomeHierarchy = useMemo(
    () =>
      filterAccountHierarchy(
        incomeStatementData.incomeHierarchyData as SerializableTreeNode,
        hierarchyFilterOptions,
      ),
    [hierarchyFilterOptions, incomeStatementData.incomeHierarchyData],
  );
  const expensesHierarchy = useMemo(() => {
    return filterAccountHierarchy(
      incomeStatementData.expensesHierarchyData as SerializableTreeNode,
      hierarchyFilterOptions,
    );
  }, [hierarchyFilterOptions, incomeStatementData.expensesHierarchyData]);
  const exportDocument = buildProfitAndLossDocument({
    title: t("common.incomeStatement"),
    reportingEntity: reportingEntityName,
    reportingEntitySource,
    ledgerName: ledgerDisplayName,
    primaryCurrency,
    conversion,
    interval: timeInterval,
    filters,
    reportDates: incomeStatementData.netProfitData.map((item) => item.date),
    fiscalYearEnd,
    income: incomeHierarchy,
    expenses: expensesHierarchy,
    netProfitBalances: incomeStatementData.netProfitData.map(
      (item) => item.balance,
    ),
    labels: {
      income: t("common.income"),
      expenses: t("common.expenses"),
      net_profit: t("reports.export.netIncome"),
    },
  });

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("common.incomeStatement")}
        description={t("common.pageDescription.incomeStatement", {
          ledgerName: ledgerDisplayName,
        })}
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
              <StatementExportMenu
                document={exportDocument}
                ready={exportReady}
              />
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
        <div className="min-h-[380px] overflow-clip rounded-xl border bg-card p-4 shadow-sm sm:p-5">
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
                    className="flex h-8 w-64 shrink-0 items-center gap-2"
                    aria-hidden="true"
                  />
                }
              >
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {(selectedTab === "income" || selectedTab === "expenses") && (
                    <ChartModeSelect
                      value={chartMode}
                      onValueChange={onChartModeChange}
                    />
                  )}
                  <IntervalSelect
                    value={timeInterval}
                    onValueChange={onTimeIntervalChange}
                  />
                  <ConversionSelect
                    value={conversion}
                    onValueChange={onConversionChange}
                    currencies={operatingCurrencies}
                  />
                </div>
              </ClientOnly>
            </div>
            <TabsContent value="netProfit" className="mt-0 space-y-3">
              <div>
                <h2
                  id={`${chartTitleId}-netProfit`}
                  className="text-base font-semibold tracking-tight flex items-center gap-2"
                >
                  <DollarSign className="h-4 w-4 text-muted-foreground" />
                  {t("common.netProfit")}
                </h2>
                <p className="text-sm text-muted-foreground mt-0.5">
                  {t("page.incomeStatement.netProfitDescription", {
                    ledgerName: ledgerDisplayName,
                  })}
                </p>
              </div>
              <DateBalanceChart
                labelledBy={`${chartTitleId}-netProfit`}
                data={incomeStatementData.netProfitData}
                interval={timeInterval}
                primarySeries={primaryCurrency}
                inverted={invertIncomeLiabilitiesEquity}
                {...unitsOf("netProfit")}
              />
            </TabsContent>
            <TabsContent value="income" className="mt-0 space-y-3">
              <div>
                <h2
                  id={`${chartTitleId}-income`}
                  className="text-base font-semibold tracking-tight flex items-center gap-2"
                >
                  <TrendingUp className="h-4 w-4 text-muted-foreground" />
                  {t("common.income")}
                </h2>
                <p className="text-sm text-muted-foreground mt-0.5">
                  {t("page.incomeStatement.incomeDescription", {
                    ledgerName: ledgerDisplayName,
                  })}
                </p>
              </div>
              <DateBalanceChart
                labelledBy={`${chartTitleId}-income`}
                data={incomeStatementData.incomeData}
                interval={timeInterval}
                primarySeries={primaryCurrency}
                chartMode={chartMode}
                inverted={invertIncomeLiabilitiesEquity}
                {...unitsOf("income")}
              />
            </TabsContent>
            <TabsContent value="expenses" className="mt-0 space-y-3">
              <div>
                <h2
                  id={`${chartTitleId}-expenses`}
                  className="text-base font-semibold tracking-tight flex items-center gap-2"
                >
                  <TrendingDown className="h-4 w-4 text-muted-foreground" />
                  {t("common.expenses")}
                </h2>
                <p className="text-sm text-muted-foreground mt-0.5">
                  {t("page.incomeStatement.expensesDescription", {
                    ledgerName: ledgerDisplayName,
                  })}
                </p>
              </div>
              <DateBalanceChart
                labelledBy={`${chartTitleId}-expenses`}
                data={incomeStatementData.expensesData}
                interval={timeInterval}
                primarySeries={primaryCurrency}
                chartMode={chartMode}
                {...unitsOf("expenses")}
              />
            </TabsContent>
            <TabsContent value="incomeBreakdown" className="mt-0">
              <HierarchyVisualizationCard
                data={incomeHierarchy}
                title={t("page.reports.hierarchyTitle", {
                  sectionName: t("common.income"),
                })}
                description={t(
                  "page.reports.hierarchyVisualizationDescription",
                  {
                    ledgerName: ledgerDisplayName,
                    sectionName: t("common.income"),
                  },
                )}
                hierarchyTitle={t("common.income")}
                inverse
                currency={primaryCurrency}
              />
            </TabsContent>
            <TabsContent value="expensesBreakdown" className="mt-0">
              <HierarchyVisualizationCard
                data={expensesHierarchy}
                title={t("page.reports.hierarchyTitle", {
                  sectionName: t("common.expenses"),
                })}
                description={t(
                  "page.reports.hierarchyVisualizationDescription",
                  {
                    ledgerName: ledgerDisplayName,
                    sectionName: t("common.expenses"),
                  },
                )}
                hierarchyTitle={t("common.expenses")}
                currency={primaryCurrency}
              />
            </TabsContent>
          </Tabs>
        </div>
      </CollapsibleChartsSection>

      {/* 2 Column Grid: Summary + Income List (left) | Expenses List (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column: Net Profit Summary + Income List */}
        <div className="space-y-4">
          {/* Income List */}
          <HierarchyListCard
            data={incomeHierarchy}
            title={t("page.reports.hierarchyListTitle", {
              sectionName: t("common.income"),
            })}
            description={t("page.reports.hierarchyListDescription", {
              ledgerName: ledgerDisplayName,
              sectionName: t("common.income"),
            })}
            primaryCurrency={primaryCurrency}
            inverted={invertIncomeLiabilitiesEquity}
            collapsePatterns={collapsePatterns}
          />
          {/* Net Profit Summary */}
          {netProfitSummaryRows && (
            <HierarchyListCard
              data={[]}
              title={t("common.netProfit")}
              description={t("page.incomeStatement.totalNetProfitOverPeriod")}
              primaryCurrency={primaryCurrency}
              inverted={invertIncomeLiabilitiesEquity}
              collapsePatterns={collapsePatterns}
              summaryRows={netProfitSummaryRows}
            />
          )}
        </div>

        {/* Right Column: Expenses List */}
        <HierarchyListCard
          data={expensesHierarchy}
          title={t("page.reports.hierarchyListTitle", {
            sectionName: t("common.expenses"),
          })}
          description={t("page.reports.hierarchyListDescription", {
            ledgerName: ledgerDisplayName,
            sectionName: t("common.expenses"),
          })}
          primaryCurrency={primaryCurrency}
          collapsePatterns={collapsePatterns}
        />
      </div>

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.overview"),
            to: `/ledger/${ledgerOwner}/${ledgerNameParam}`,
          },
          {
            label: t("common.relatedLinks.balanceSheet"),
            to: `/ledger/${ledgerOwner}/${ledgerNameParam}/balance-sheet`,
          },
          {
            label: t("common.relatedLinks.cashFlow"),
            to: `/ledger/${ledgerOwner}/${ledgerNameParam}/cash-flow`,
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
