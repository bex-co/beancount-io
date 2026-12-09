export interface TranslationEntry {
  message: string;
  description: string;
}

const nlTrialBalance: Record<string, TranslationEntry> = {
  "page.trialBalance.assetsHierarchy": {
    message: "Activahiërarchie",
    description: "Title for assets hierarchy card",
  },
  "page.trialBalance.assetsHierarchyDescription": {
    message: "Visuele weergave van de samenstelling van activa in {ledgerName}",
    description: "Description for assets hierarchy visualization",
  },
  "page.trialBalance.equityHierarchy": {
    message: "Eigen vermogen hiërarchie",
    description: "Title for equity hierarchy card",
  },
  "page.trialBalance.equityHierarchyDescription": {
    message:
      "Visuele weergave van de samenstelling van eigen vermogen in {ledgerName}",
    description: "Description for equity hierarchy visualization",
  },
  "page.trialBalance.expensesHierarchy": {
    message: "Uitgavenhiërarchie",
    description: "Title for expenses hierarchy card",
  },
  "page.trialBalance.expensesHierarchyDescription": {
    message:
      "Visuele weergave van de samenstelling van uitgaven in {ledgerName}",
    description: "Description for expenses hierarchy visualization",
  },
  "page.trialBalance.incomeHierarchy": {
    message: "Inkomstenhiërarchie",
    description: "Title for income hierarchy card",
  },
  "page.trialBalance.incomeHierarchyDescription": {
    message:
      "Visuele weergave van de samenstelling van inkomsten in {ledgerName}",
    description: "Description for income hierarchy visualization",
  },
  "page.trialBalance.liabilitiesHierarchy": {
    message: "Passivahiërarchie",
    description: "Title for liabilities hierarchy card",
  },
  "page.trialBalance.liabilitiesHierarchyDescription": {
    message:
      "Visuele weergave van de samenstelling van passiva in {ledgerName}",
    description: "Description for liabilities hierarchy visualization",
  },
  "page.trialBalance.noData": {
    message: "Geen proefbalansgegevens gevonden voor dit grootboek.",
    description: "Message when no trial balance data exists",
  },
  "page.trialBalance.overviewTitle": {
    message: "Proefbalans",
    description: "Title for trial balance overview section",
  },
  "page.trialBalance.overviewDescription": {
    message:
      "Uitgebreid overzicht van alle rekeningen met hun saldi voor alle rekeningtypen",
    description: "Description for trial balance overview",
  },
  "page.trialBalance.valuationAdjustment": {
    message: "Waarderings- en omrekeningsverschil",
    description:
      "Trial balance summary row: what valuing holdings and currencies leaves unbalanced, so the roots net to zero",
  },
  "page.trialBalance.reconciliationAtCost": {
    message: "Aansluitingsverschil (tegen kostprijs)",
    description:
      "Trial Balance reconciliation row when the report displays another valuation basis",
  },
  "page.trialBalance.roundingResidual": {
    message: "Afrondingsverschil",
    description:
      "Trial balance summary row: the rounding the ledger's tolerance accepted when a transaction balanced only within it, so the roots net to zero",
  },
};

export default nlTrialBalance;
