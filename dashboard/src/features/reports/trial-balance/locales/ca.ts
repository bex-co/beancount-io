export interface TranslationEntry {
  message: string;
  description: string;
}

const caTrialBalance: Record<string, TranslationEntry> = {
  "page.trialBalance.assetsHierarchy": {
    message: "Jerarquia d'actius",
    description: "Title for assets hierarchy card",
  },
  "page.trialBalance.assetsHierarchyDescription": {
    message: "Representació visual de la composició d'actius de {ledgerName}",
    description: "Description for assets hierarchy visualization",
  },
  "page.trialBalance.equityHierarchy": {
    message: "Jerarquia del patrimoni net",
    description: "Title for equity hierarchy card",
  },
  "page.trialBalance.equityHierarchyDescription": {
    message:
      "Representació visual de la composició dels fons propis de {ledgerName}",
    description: "Description for equity hierarchy visualization",
  },
  "page.trialBalance.expensesHierarchy": {
    message: "Jerarquia de despeses",
    description: "Title for expenses hierarchy card",
  },
  "page.trialBalance.expensesHierarchyDescription": {
    message:
      "Representació visual de la composició de despeses de {ledgerName}",
    description: "Description for expenses hierarchy visualization",
  },
  "page.trialBalance.incomeHierarchy": {
    message: "Jerarquia d'ingressos",
    description: "Title for income hierarchy card",
  },
  "page.trialBalance.incomeHierarchyDescription": {
    message:
      "Representació visual de la composició d'ingressos de {ledgerName}",
    description: "Description for income hierarchy visualization",
  },
  "page.trialBalance.liabilitiesHierarchy": {
    message: "Jerarquia de passius",
    description: "Title for liabilities hierarchy card",
  },
  "page.trialBalance.liabilitiesHierarchyDescription": {
    message: "Representació visual de la composició de passius de {ledgerName}",
    description: "Description for liabilities hierarchy visualization",
  },
  "page.trialBalance.noData": {
    message:
      "No s'han trobat dades del balanç de comprovació per a aquest llibre.",
    description: "Message when no trial balance data exists",
  },
  "page.trialBalance.overviewTitle": {
    message: "Balanç de comprovació",
    description: "Title for trial balance overview section",
  },
  "page.trialBalance.overviewDescription": {
    message:
      "Visió general completa de tots els comptes amb els seus saldos per a tots els tipus de compte",
    description: "Description for trial balance overview",
  },
  "page.trialBalance.valuationAdjustment": {
    message: "Ajust de valoració i conversió",
    description:
      "Trial balance summary row: what valuing holdings and currencies leaves unbalanced, so the roots net to zero",
  },
  "page.trialBalance.reconciliationAtCost": {
    message: "Diferència de conciliació (a cost)",
    description:
      "Trial Balance reconciliation row when the report displays another valuation basis",
  },
  "page.trialBalance.roundingResidual": {
    message: "Diferència d'arrodoniment",
    description:
      "Trial balance summary row: the rounding the ledger's tolerance accepted when a transaction balanced only within it, so the roots net to zero",
  },
};

export default caTrialBalance;
