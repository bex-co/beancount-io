export interface TranslationEntry {
  message: string;
  description: string;
}

const enTrialBalance: Record<string, TranslationEntry> = {
  "page.trialBalance.noData": {
    message: "No trial balance data found for this ledger.",
    description: "Message when no trial balance data exists",
  },
  "page.trialBalance.overviewTitle": {
    message: "Trial Balance",
    description: "Title for trial balance overview section",
  },
  "page.trialBalance.overviewDescription": {
    message:
      "Comprehensive overview of all accounts with their balances across all account types",
    description: "Description for trial balance overview",
  },
  "page.trialBalance.assetsHierarchy": {
    message: "Assets Hierarchy",
    description: "Title for assets hierarchy card",
  },
  "page.trialBalance.assetsHierarchyDescription": {
    message:
      "Visual representation of the composition of assets in {ledgerName}",
    description: "Description for assets hierarchy visualization",
  },
  "page.trialBalance.liabilitiesHierarchy": {
    message: "Liabilities Hierarchy",
    description: "Title for liabilities hierarchy card",
  },
  "page.trialBalance.liabilitiesHierarchyDescription": {
    message:
      "Visual representation of the composition of liabilities in {ledgerName}",
    description: "Description for liabilities hierarchy visualization",
  },
  "page.trialBalance.incomeHierarchy": {
    message: "Income Hierarchy",
    description: "Title for income hierarchy card",
  },
  "page.trialBalance.incomeHierarchyDescription": {
    message:
      "Visual representation of the composition of income in {ledgerName}",
    description: "Description for income hierarchy visualization",
  },
  "page.trialBalance.expensesHierarchy": {
    message: "Expenses Hierarchy",
    description: "Title for expenses hierarchy card",
  },
  "page.trialBalance.expensesHierarchyDescription": {
    message:
      "Visual representation of the composition of expenses in {ledgerName}",
    description: "Description for expenses hierarchy visualization",
  },
  "page.trialBalance.equityHierarchy": {
    message: "Equity Hierarchy",
    description: "Title for equity hierarchy card",
  },
  "page.trialBalance.equityHierarchyDescription": {
    message:
      "Visual representation of the composition of equity in {ledgerName}",
    description: "Description for equity hierarchy visualization",
  },
  "page.trialBalance.valuationAdjustment": {
    message: "Valuation/translation adjustment",
    description:
      "Trial balance summary row: what valuing holdings and currencies leaves unbalanced, so the roots net to zero",
  },
  "page.trialBalance.reconciliationAtCost": {
    message: "Reconciliation Difference (at cost)",
    description:
      "Trial Balance reconciliation row when the report displays another valuation basis",
  },
  "page.trialBalance.roundingResidual": {
    message: "Rounding residual",
    description:
      "Trial balance summary row: the rounding the ledger's tolerance accepted when a transaction balanced only within it, so the roots net to zero",
  },
};

export default enTrialBalance;
