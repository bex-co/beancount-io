import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import { ClientOnly } from "@tanstack/react-router";
import { Tabs, TabsContent } from "@/common/components/ui/tabs";
import { TrendingUp, Wallet, TrendingDown, Scale } from "lucide-react";
import type {
  GetLedgerBalanceSheetQuery,
  SerializableTreeNode,
} from "@/graphql/definitions";
import { LineChart } from "./line-chart";
import type { LegendSelection } from "../lib/legend-selection";
import { HierarchyVisualizationCard } from "./hierarchy-visualization-card";
import { HierarchyListCard } from "./hierarchy-list-card";
import { useId, useMemo, type ReactNode } from "react";
import type { ChartInterval, ConversionOption } from "@/common/types/chart";
import {
  ChartsToggleButton,
  CollapsibleChartsSection,
} from "../components/collapsible-charts-section";
import { useChartsVisibility } from "../components/use-charts-visibility";
import { UnrootedAccountsNotice } from "../components/unrooted-accounts-notice";
import { IntervalSelect } from "@/common/components/interval-select";
import { ConversionSelect } from "@/common/components/conversion-select";
import { ResponsiveTabTriggerList } from "@/common/components/responsive-tab-trigger-list";
import { useTranslations } from "@/common/hooks/use-translations";
import { cn } from "@/common/lib/utils/utils";
import { filterAccountHierarchy, type AccountCloseDates } from "./utils";
import type { LedgerSearchParams } from "@/common/providers/ledger-search-params-provider/context";
import { StatementExportMenu } from "../export/statement-export-menu";
import {
  buildBalanceSheetDocument,
  type ReportingEntitySource,
} from "../export/model";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";

interface BalanceSheetContentProps {
  /**
   * The settled report, or undefined while its read is pending, failed or
   * came back empty. The heading and toolbar stay mounted either way, so the
   * select the reader just used keeps focus, and `renderStatus` takes the
   * figures' place (w5/1233).
   */
  balanceSheetData:
    | GetLedgerBalanceSheetQuery["getLedgerBalanceSheet"]
    | undefined;
  /**
   * What stands in for the figures without `balanceSheetData`. Told whether
   * the toolbar shows (it hides with the charts), so a refusal can offer its
   * own way out only when the toolbar's selects are out of reach.
   */
  renderStatus?: (toolbarShown: boolean) => ReactNode;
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
  conversion: ConversionOption;
  onConversionChange: (value: ConversionOption) => void;
  /**
   * Owned by the page, which keeps it in the URL through a scope edit that
   * remounts this component, so the reader's chart stays selected.
   */
  selectedTab: string;
  onSelectedTabChange: (value: string) => void;
  timeInterval: ChartInterval;
  onTimeIntervalChange: (value: ChartInterval) => void;
  /**
   * The units chosen in each chart's legend, by view. Page-owned for the
   * same reason as the selected chart: a regrouped period keeps them
   * (w4/m51).
   */
  unitSelections: Partial<Record<string, LegendSelection>>;
  onUnitSelectionChange: (view: string, selected: LegendSelection) => void;
  invertIncomeLiabilitiesEquity: boolean;
  showZeroBalance: boolean;
  showZeroTransactions: boolean;
  showClosedAccounts: boolean;
  accountCloseDates: AccountCloseDates;
  /** The statement's last day, from its time filter; null for all time. */
  periodEnd: string | null;
  collapsePatterns: string[];
  filters: LedgerSearchParams;
  fiscalYearEnd: FiscalYearEnd;
  /** False while replacement report data is pending (export/print gated). */
  exportReady?: boolean;
}

export function BalanceSheetContent({
  balanceSheetData,
  renderStatus,
  primaryCurrency,
  conversionCurrencies = [primaryCurrency],
  reportingEntityName,
  reportingEntitySource,
  ledgerDisplayName,
  ledgerOwner,
  ledgerNameParam,
  conversion,
  onConversionChange,
  selectedTab,
  onSelectedTabChange,
  timeInterval,
  onTimeIntervalChange,
  unitSelections,
  onUnitSelectionChange,
  invertIncomeLiabilitiesEquity,
  showZeroBalance,
  showZeroTransactions,
  showClosedAccounts,
  accountCloseDates,
  periodEnd,
  collapsePatterns,
  filters,
  fiscalYearEnd,
  exportReady = true,
}: BalanceSheetContentProps) {
  const { t } = useTranslations();
  const chartTitleId = useId();
  const unitsOf = (view: string) => ({
    legendSelection: unitSelections[view],
    onLegendSelectionChange: (selected: LegendSelection) =>
      onUnitSelectionChange(view, selected),
  });
  const tabOptions = [
    { label: t("common.netWorth"), value: "netWorth" },
    { label: t("common.assets"), value: "assets" },
    { label: t("common.liabilities"), value: "liabilities" },
    { label: t("common.equity"), value: "equity" },
    { label: t("page.balanceSheet.assetsBreakdown"), value: "assetsBreakdown" },
    {
      label: t("page.balanceSheet.liabilitiesBreakdown"),
      value: "liabilitiesBreakdown",
    },
    { label: t("page.balanceSheet.equityBreakdown"), value: "equityBreakdown" },
  ];
  const { chartsVisible, toggleChartsVisible, chartsSectionId } =
    useChartsVisibility("balanceSheet");

  // Memoized so unrelated re-renders (for example toggling the charts section)
  // keep the same tree identities — HierarchyList re-derives its expanded nodes
  // whenever `data` changes identity, which would reopen collapsed branches.
  const hierarchyFilterOptions = useMemo(
    () => ({
      showZeroBalance,
      showZeroTransactions,
      showClosedAccounts,
      accountCloseDates,
      periodEnd,
    }),
    [
      showZeroBalance,
      showZeroTransactions,
      showClosedAccounts,
      accountCloseDates,
      periodEnd,
    ],
  );

  const hierarchies = useMemo(
    () =>
      balanceSheetData && {
        assets: filterAccountHierarchy(
          balanceSheetData.assetsHierarchyData as SerializableTreeNode,
          hierarchyFilterOptions,
        ),
        liabilities: filterAccountHierarchy(
          balanceSheetData.liabilitiesHierarchyData as SerializableTreeNode,
          hierarchyFilterOptions,
        ),
        equity: filterAccountHierarchy(
          balanceSheetData.equityHierarchyData as SerializableTreeNode,
          hierarchyFilterOptions,
        ),
      },
    [balanceSheetData, hierarchyFilterOptions],
  );
  const exportDocument =
    balanceSheetData &&
    hierarchies &&
    buildBalanceSheetDocument({
      title: t("common.balanceSheet"),
      reportingEntity: reportingEntityName,
      reportingEntitySource,
      ledgerName: ledgerDisplayName,
      primaryCurrency,
      conversion,
      interval: timeInterval,
      filters,
      reportDates: [
        ...balanceSheetData.netWorthData,
        ...balanceSheetData.assetsData,
        ...balanceSheetData.liabilitiesData,
        ...balanceSheetData.equityData,
      ].map((item) => item.date),
      fiscalYearEnd,
      assets: hierarchies.assets,
      liabilities: hierarchies.liabilities,
      equity: hierarchies.equity,
      labels: {
        assets: t("common.assets"),
        liabilities: t("common.liabilities"),
        equity: t("common.equity"),
      },
    });

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("common.balanceSheet")}
        description={t("common.pageDescription.balanceSheet", {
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
      <UnrootedAccountsNotice accounts={balanceSheetData?.unrootedAccounts} />
      {/* Collapsible Chart Section */}
      <CollapsibleChartsSection
        id={chartsSectionId}
        chartsVisible={chartsVisible}
      >
        <div
          className={cn(
            "overflow-clip rounded-xl border bg-card p-4 shadow-sm sm:p-5",
            hierarchies && "min-h-[380px]",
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
                    className="flex h-8 w-64 shrink-0 items-center gap-2"
                    aria-hidden="true"
                  />
                }
              >
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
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
            {balanceSheetData && hierarchies && (
              <>
                <TabsContent value="netWorth" className="mt-0 space-y-3">
                  <div>
                    <h2
                      id={`${chartTitleId}-netWorth`}
                      className="text-base font-semibold tracking-tight flex items-center gap-2"
                    >
                      <TrendingUp className="h-4 w-4 text-muted-foreground" />
                      {t("common.netWorth")}
                    </h2>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      {t("page.balanceSheet.netWorthDescription", {
                        ledgerName: ledgerDisplayName,
                      })}
                    </p>
                  </div>
                  <LineChart
                    labelledBy={`${chartTitleId}-netWorth`}
                    data={balanceSheetData.netWorthData}
                    {...unitsOf("netWorth")}
                    interval={timeInterval}
                    primarySeries={primaryCurrency}
                  />
                </TabsContent>
                <TabsContent value="assets" className="mt-0 space-y-3">
                  <div>
                    <h2
                      id={`${chartTitleId}-assets`}
                      className="text-base font-semibold tracking-tight flex items-center gap-2"
                    >
                      <Wallet className="h-4 w-4 text-muted-foreground" />
                      {t("common.assets")}
                    </h2>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      {t("page.balanceSheet.assetsDescription", {
                        ledgerName: ledgerDisplayName,
                      })}
                    </p>
                  </div>
                  <LineChart
                    labelledBy={`${chartTitleId}-assets`}
                    data={balanceSheetData.assetsData}
                    {...unitsOf("assets")}
                    interval={timeInterval}
                    primarySeries={primaryCurrency}
                  />
                </TabsContent>
                <TabsContent value="liabilities" className="mt-0 space-y-3">
                  <div>
                    <h2
                      id={`${chartTitleId}-liabilities`}
                      className="text-base font-semibold tracking-tight flex items-center gap-2"
                    >
                      <TrendingDown className="h-4 w-4 text-muted-foreground" />
                      {t("common.liabilities")}
                    </h2>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      {t("page.balanceSheet.liabilitiesDescription", {
                        ledgerName: ledgerDisplayName,
                      })}
                    </p>
                  </div>
                  <LineChart
                    labelledBy={`${chartTitleId}-liabilities`}
                    data={balanceSheetData.liabilitiesData}
                    {...unitsOf("liabilities")}
                    interval={timeInterval}
                    primarySeries={primaryCurrency}
                    inverted={invertIncomeLiabilitiesEquity}
                  />
                </TabsContent>
                <TabsContent value="equity" className="mt-0 space-y-3">
                  <div>
                    <h2
                      id={`${chartTitleId}-equity`}
                      className="text-base font-semibold tracking-tight flex items-center gap-2"
                    >
                      <Scale className="h-4 w-4 text-muted-foreground" />
                      {t("common.equity")}
                    </h2>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      {t("page.balanceSheet.equityDescription", {
                        ledgerName: ledgerDisplayName,
                      })}
                    </p>
                  </div>
                  <LineChart
                    labelledBy={`${chartTitleId}-equity`}
                    data={balanceSheetData.equityData}
                    {...unitsOf("equity")}
                    interval={timeInterval}
                    primarySeries={primaryCurrency}
                    inverted={invertIncomeLiabilitiesEquity}
                  />
                </TabsContent>
                <TabsContent value="assetsBreakdown" className="mt-0">
                  <HierarchyVisualizationCard
                    data={hierarchies.assets}
                    title={t("page.balanceSheet.assetsBreakdown")}
                    description={t(
                      "page.reports.hierarchyVisualizationDescription",
                      {
                        ledgerName: ledgerDisplayName,
                        sectionName: t("common.assets"),
                      },
                    )}
                    hierarchyTitle={t("common.assets")}
                    currency={primaryCurrency}
                  />
                </TabsContent>
                <TabsContent value="liabilitiesBreakdown" className="mt-0">
                  <HierarchyVisualizationCard
                    data={hierarchies.liabilities}
                    title={t("page.balanceSheet.liabilitiesBreakdown")}
                    description={t(
                      "page.reports.hierarchyVisualizationDescription",
                      {
                        ledgerName: ledgerDisplayName,
                        sectionName: t("common.liabilities"),
                      },
                    )}
                    hierarchyTitle={t("common.liabilities")}
                    inverse
                    currency={primaryCurrency}
                  />
                </TabsContent>
                <TabsContent value="equityBreakdown" className="mt-0">
                  <HierarchyVisualizationCard
                    data={hierarchies.equity}
                    title={t("page.balanceSheet.equityBreakdown")}
                    description={t(
                      "page.reports.hierarchyVisualizationDescription",
                      {
                        ledgerName: ledgerDisplayName,
                        sectionName: t("common.equity"),
                      },
                    )}
                    hierarchyTitle={t("common.equity")}
                    inverse
                    currency={primaryCurrency}
                  />
                </TabsContent>
              </>
            )}
          </Tabs>
        </div>
      </CollapsibleChartsSection>

      {/* 2 Column Grid: Assets List (left) | Liabilities + Equity Lists (right) */}
      {hierarchies ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left Column: Assets List */}
          <HierarchyListCard
            data={hierarchies.assets}
            branchTable="assets"
            title={t("page.reports.hierarchyListTitle", {
              sectionName: t("common.assets"),
            })}
            description={t("page.reports.hierarchyListDescription", {
              ledgerName: ledgerDisplayName,
              sectionName: t("common.assets"),
            })}
            primaryCurrency={primaryCurrency}
            conversion={conversion}
            collapsePatterns={collapsePatterns}
          />

          {/* Right Column: Liabilities + Equity Lists */}
          <div className="space-y-6">
            <HierarchyListCard
              data={hierarchies.liabilities}
              branchTable="liabilities"
              title={t("page.reports.hierarchyListTitle", {
                sectionName: t("common.liabilities"),
              })}
              description={t("page.reports.hierarchyListDescription", {
                ledgerName: ledgerDisplayName,
                sectionName: t("common.liabilities"),
              })}
              primaryCurrency={primaryCurrency}
              conversion={conversion}
              inverted={invertIncomeLiabilitiesEquity}
              collapsePatterns={collapsePatterns}
            />
            <HierarchyListCard
              data={hierarchies.equity}
              branchTable="equity"
              title={t("page.reports.hierarchyListTitle", {
                sectionName: t("common.equity"),
              })}
              description={t("page.reports.hierarchyListDescription", {
                ledgerName: ledgerDisplayName,
                sectionName: t("common.equity"),
              })}
              primaryCurrency={primaryCurrency}
              conversion={conversion}
              inverted={invertIncomeLiabilitiesEquity}
              collapsePatterns={collapsePatterns}
            />
          </div>
        </div>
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
