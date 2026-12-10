import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import { ClientOnly } from "@tanstack/react-router";
import { Tabs, TabsContent } from "@/common/components/ui/tabs";
import {
  type GetLedgerTrialBalanceQuery,
  type SerializableTreeNode,
} from "@/graphql/definitions";
import { ResponsiveTabTriggerList } from "@/common/components/responsive-tab-trigger-list";
import { useMemo, type ReactNode } from "react";
import { HierarchyList } from "../balance-sheet/hierarchy-list";
import { HierarchyVisualizationCard } from "../balance-sheet/hierarchy-visualization-card";
import { List } from "lucide-react";
import type { ConversionOption } from "@/common/types/chart";
import { ConversionSelect } from "@/common/components/conversion-select";
import {
  ChartsToggleButton,
  CollapsibleChartsSection,
} from "../components/collapsible-charts-section";
import { useChartsVisibility } from "../components/use-charts-visibility";
import { useTranslations } from "@/common/hooks/use-translations";
import { useRecordedPlaces } from "@/features/reports/components/recorded-places-context";
import { cn } from "@/common/lib/utils/utils";
import {
  filterAccountHierarchy,
  type AccountCloseDates,
} from "../balance-sheet/utils";
import type { HierarchySummaryRow } from "../balance-sheet/hierarchy-list-types";
import {
  computeTrialBalanceDisplayLines,
  computeTrialBalanceReconciliation,
  hasTrialBalanceReconciliationDifference,
} from "./lib/trial-balance-summary";
import { TRIAL_BALANCE_VIEWS } from "./search";

interface TrialBalanceContentProps {
  /**
   * The settled report, or undefined while its read is pending, failed or
   * came back empty. The heading and toolbar stay mounted either way, so the
   * select the reader just used keeps focus, and `renderStatus` takes the
   * figures' place (w5/1233).
   */
  trialBalanceData:
    | GetLedgerTrialBalanceQuery["getLedgerTrialBalance"]
    | undefined;
  /**
   * What stands in for the figures without `trialBalanceData`. Told whether
   * the toolbar shows (it hides with the charts), so a refusal can offer its
   * own way out only when the toolbar's select is out of reach.
   */
  renderStatus?: (toolbarShown: boolean) => ReactNode;
  atCostData?: GetLedgerTrialBalanceQuery["getLedgerTrialBalance"];
  primaryCurrency: string;
  /**
   * Every currency the conversion selector offers, in ledger order. Defaults
   * to the primary alone, matching the single-currency selector of old.
   */
  conversionCurrencies?: readonly string[];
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
  invertIncomeLiabilitiesEquity: boolean;
  showZeroBalance: boolean;
  showZeroTransactions: boolean;
  showClosedAccounts: boolean;
  accountCloseDates: AccountCloseDates;
  /** The statement's last day, from its time filter; null for all time. */
  periodEnd: string | null;
  collapsePatterns: string[];
}

export function TrialBalanceContent({
  trialBalanceData,
  renderStatus,
  atCostData,
  primaryCurrency,
  conversionCurrencies = [primaryCurrency],
  ledgerDisplayName,
  ledgerOwner,
  ledgerNameParam,
  conversion,
  onConversionChange,
  selectedTab,
  onSelectedTabChange,
  invertIncomeLiabilitiesEquity,
  showZeroBalance,
  showZeroTransactions,
  showClosedAccounts,
  accountCloseDates,
  periodEnd,
  collapsePatterns,
}: TrialBalanceContentProps) {
  const { t } = useTranslations();
  const tabOptions = TRIAL_BALANCE_VIEWS.map((value) => ({
    label: t(`common.${value}`),
    value,
  }));
  const { chartsVisible, toggleChartsVisible, chartsSectionId } =
    useChartsVisibility("trialBalance");
  // The page reads them; the export never refetches.
  const recordedPlaces = useRecordedPlaces();

  const hierarchies = useMemo(() => {
    if (!trialBalanceData) return undefined;
    const filterOptions = {
      showZeroBalance,
      showZeroTransactions,
      showClosedAccounts,
      accountCloseDates,
      periodEnd,
    };
    return {
      assets: filterAccountHierarchy(
        trialBalanceData.assetsHierarchyData as SerializableTreeNode,
        filterOptions,
      ),
      liabilities: filterAccountHierarchy(
        trialBalanceData.liabilitiesHierarchyData as SerializableTreeNode,
        filterOptions,
      ),
      income: filterAccountHierarchy(
        trialBalanceData.incomeHierarchyData as SerializableTreeNode,
        filterOptions,
      ),
      expenses: filterAccountHierarchy(
        trialBalanceData.expensesHierarchyData as SerializableTreeNode,
        filterOptions,
      ),
      equity: filterAccountHierarchy(
        trialBalanceData.equityHierarchyData as SerializableTreeNode,
        filterOptions,
      ),
      other: (trialBalanceData.otherHierarchyData ?? []).map((root) =>
        filterAccountHierarchy(root as SerializableTreeNode, filterOptions),
      ),
    };
  }, [
    trialBalanceData,
    showZeroBalance,
    showZeroTransactions,
    showClosedAccounts,
    accountCloseDates,
    periodEnd,
  ]);

  const hierarchyData = useMemo(
    () =>
      hierarchies && [
        ...TRIAL_BALANCE_VIEWS.map((view) => {
          const hierarchy = hierarchies[view];
          return view === "assets" || view === "expenses"
            ? hierarchy
            : { ...hierarchy, inverted: invertIncomeLiabilitiesEquity };
        }),
        ...hierarchies.other,
      ],
    [hierarchies, invertIncomeLiabilitiesEquity],
  );

  const trialBalanceSummaryRows = useMemo((): HierarchySummaryRow[] => {
    if (!trialBalanceData || !hierarchyData) return [];
    const line = (value: unknown) =>
      (value ?? null) as Record<string, string> | null;
    const printed = computeTrialBalanceDisplayLines(
      hierarchyData,
      line(trialBalanceData.valuationAdjustment),
      line(trialBalanceData.roundingResidual),
      conversion,
      recordedPlaces,
    );
    const lines = [
      {
        label: t("page.trialBalance.valuationAdjustment"),
        balance: printed.valuation,
      },
      {
        label: t("page.trialBalance.roundingResidual"),
        balance: printed.rounding,
      },
    ];
    // Equity lines use the credit roots' display sign and conversion.
    const rows = lines.flatMap(({ label, balance }) =>
      hasTrialBalanceReconciliationDifference(balance)
        ? [{ label, balance, inverted: invertIncomeLiabilitiesEquity }]
        : [],
    );

    const atCost = conversion === "at_cost";
    const basis = atCost ? trialBalanceData : atCostData;
    if (!basis) return rows;

    const difference = computeTrialBalanceReconciliation(
      [
        basis.equityHierarchyData,
        basis.liabilitiesHierarchyData,
        basis.incomeHierarchyData,
        basis.assetsHierarchyData,
        basis.expensesHierarchyData,
        ...(basis.otherHierarchyData ?? []),
      ] as SerializableTreeNode[],
      line(basis.valuationAdjustment),
      line(basis.roundingResidual),
    );
    if (Object.keys(difference).length === 0) return rows;

    return [
      ...rows,
      {
        label: atCost
          ? t("reports.export.reconciliationDifference")
          : t("page.trialBalance.reconciliationAtCost"),
        balance: difference,
        bold: true,
      },
    ];
  }, [
    atCostData,
    conversion,
    recordedPlaces,
    hierarchyData,
    trialBalanceData,
    invertIncomeLiabilitiesEquity,
    t,
  ]);

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("common.trialBalance")}
        description={t("common.pageDescription.trialBalance", {
          ledgerName: ledgerDisplayName,
        })}
        actions={
          <ClientOnly
            fallback={
              <div
                className="flex h-8 w-32 shrink-0 items-center gap-2"
                aria-hidden="true"
              />
            }
          >
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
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
            hierarchies && "min-h-[380px]",
          )}
        >
          {/* Tabbed Interface */}
          <Tabs value={selectedTab} onValueChange={onSelectedTabChange}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <ResponsiveTabTriggerList
                selectedTab={selectedTab}
                setSelectedTab={onSelectedTabChange}
                tabOptions={tabOptions}
              />
              <ClientOnly
                fallback={
                  <div
                    className="flex h-8 w-44 max-w-full items-center gap-2"
                    aria-hidden="true"
                  />
                }
              >
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  <ConversionSelect
                    value={conversion}
                    onValueChange={onConversionChange}
                    currencies={conversionCurrencies}
                  />
                </div>
              </ClientOnly>
            </div>

            {hierarchies && (
              <>
                {/* Assets Tab */}
                <TabsContent value="assets">
                  <HierarchyVisualizationCard
                    data={hierarchies.assets}
                    title={t("page.trialBalance.assetsHierarchy")}
                    description={t(
                      "page.trialBalance.assetsHierarchyDescription",
                      {
                        ledgerName: ledgerDisplayName,
                      },
                    )}
                    hierarchyTitle={t("common.assets")}
                    currency={primaryCurrency}
                  />
                </TabsContent>

                {/* Liabilities Tab */}
                <TabsContent value="liabilities">
                  <HierarchyVisualizationCard
                    data={hierarchies.liabilities}
                    title={t("page.trialBalance.liabilitiesHierarchy")}
                    description={t(
                      "page.trialBalance.liabilitiesHierarchyDescription",
                      {
                        ledgerName: ledgerDisplayName,
                      },
                    )}
                    hierarchyTitle={t("common.liabilities")}
                    inverse
                    currency={primaryCurrency}
                  />
                </TabsContent>

                {/* Equity Tab */}
                <TabsContent value="equity">
                  <HierarchyVisualizationCard
                    data={hierarchies.equity}
                    title={t("page.trialBalance.equityHierarchy")}
                    description={t(
                      "page.trialBalance.equityHierarchyDescription",
                      {
                        ledgerName: ledgerDisplayName,
                      },
                    )}
                    hierarchyTitle={t("common.equity")}
                    inverse
                    currency={primaryCurrency}
                  />
                </TabsContent>

                {/* Income Tab */}
                <TabsContent value="income">
                  <HierarchyVisualizationCard
                    data={hierarchies.income}
                    title={t("page.trialBalance.incomeHierarchy")}
                    description={t(
                      "page.trialBalance.incomeHierarchyDescription",
                      {
                        ledgerName: ledgerDisplayName,
                      },
                    )}
                    hierarchyTitle={t("common.income")}
                    inverse
                    currency={primaryCurrency}
                  />
                </TabsContent>

                {/* Expenses Tab */}
                <TabsContent value="expenses">
                  <HierarchyVisualizationCard
                    data={hierarchies.expenses}
                    title={t("page.trialBalance.expensesHierarchy")}
                    description={t(
                      "page.trialBalance.expensesHierarchyDescription",
                      {
                        ledgerName: ledgerDisplayName,
                      },
                    )}
                    hierarchyTitle={t("common.expenses")}
                    currency={primaryCurrency}
                  />
                </TabsContent>
              </>
            )}
          </Tabs>
        </div>
      </CollapsibleChartsSection>

      {hierarchyData ? (
        <section
          aria-labelledby="trial-balance-hierarchy-heading"
          className="overflow-clip rounded-xl border bg-card shadow-sm"
        >
          <div className="border-b bg-muted/20 px-4 py-3">
            <h2
              id="trial-balance-hierarchy-heading"
              className="flex items-center gap-2 text-base font-semibold tracking-tight text-foreground"
            >
              <List
                className="h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              {t("page.trialBalance.overviewTitle")}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("page.trialBalance.overviewDescription")}
            </p>
          </div>
          <HierarchyList
            data={hierarchyData}
            branchTable="balances"
            primaryCurrency={primaryCurrency}
            conversion={conversion}
            collapsePatterns={collapsePatterns}
            summaryRows={trialBalanceSummaryRows}
            ariaLabelledBy="trial-balance-hierarchy-heading"
            withinNamedSection
          />
        </section>
      ) : (
        renderStatus?.(chartsVisible)
      )}

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.balanceSheet"),
            to: `/ledger/${ledgerOwner}/${ledgerNameParam}/balance-sheet`,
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
            label: t("common.relatedLinks.overview"),
            to: `/ledger/${ledgerOwner}/${ledgerNameParam}`,
          },
        ]}
      />
    </LedgerPage>
  );
}
