export interface TranslationEntry {
  message: string;
  description: string;
}

const frTrialBalance: Record<string, TranslationEntry> = {
  "page.trialBalance.assetsHierarchy": {
    message: "Hiérarchie des actifs",
    description: "Title for assets hierarchy card",
  },
  "page.trialBalance.assetsHierarchyDescription": {
    message:
      "Représentation visuelle de la composition des actifs de {ledgerName}",
    description: "Description for assets hierarchy visualization",
  },
  "page.trialBalance.equityHierarchy": {
    message: "Hiérarchie des capitaux propres",
    description: "Title for equity hierarchy card",
  },
  "page.trialBalance.equityHierarchyDescription": {
    message:
      "Représentation visuelle de la composition des capitaux propres de {ledgerName}",
    description: "Description for equity hierarchy visualization",
  },
  "page.trialBalance.expensesHierarchy": {
    message: "Hiérarchie des dépenses",
    description: "Title for expenses hierarchy card",
  },
  "page.trialBalance.expensesHierarchyDescription": {
    message:
      "Représentation visuelle de la composition des dépenses de {ledgerName}",
    description: "Description for expenses hierarchy visualization",
  },
  "page.trialBalance.incomeHierarchy": {
    message: "Hiérarchie des revenus",
    description: "Title for income hierarchy card",
  },
  "page.trialBalance.incomeHierarchyDescription": {
    message:
      "Représentation visuelle de la composition des revenus de {ledgerName}",
    description: "Description for income hierarchy visualization",
  },
  "page.trialBalance.liabilitiesHierarchy": {
    message: "Hiérarchie des passifs",
    description: "Title for liabilities hierarchy card",
  },
  "page.trialBalance.liabilitiesHierarchyDescription": {
    message:
      "Représentation visuelle de la composition des passifs de {ledgerName}",
    description: "Description for liabilities hierarchy visualization",
  },
  "page.trialBalance.noData": {
    message:
      "Aucune donnée de balance de vérification trouvée pour ce grand livre.",
    description: "Message when no trial balance data exists",
  },
  "page.trialBalance.overviewTitle": {
    message: "Balance de vérification",
    description: "Title for trial balance overview section",
  },
  "page.trialBalance.overviewDescription": {
    message:
      "Vue d'ensemble complète de tous les comptes avec leurs soldes pour tous les types de comptes",
    description: "Description for trial balance overview",
  },
  "page.trialBalance.valuationAdjustment": {
    message: "Écart de valorisation et de conversion",
    description:
      "Trial balance summary row: what valuing holdings and currencies leaves unbalanced, so the roots net to zero",
  },
  "page.trialBalance.reconciliationAtCost": {
    message: "Écart de rapprochement (au coût)",
    description:
      "Trial Balance reconciliation row when the report displays another valuation basis",
  },
  "page.trialBalance.roundingResidual": {
    message: "Écart d'arrondi",
    description:
      "Trial balance summary row: the rounding the ledger's tolerance accepted when a transaction balanced only within it, so the roots net to zero",
  },
};

export default frTrialBalance;
