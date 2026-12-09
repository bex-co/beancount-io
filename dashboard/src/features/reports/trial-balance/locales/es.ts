export interface TranslationEntry {
  message: string;
  description: string;
}

const esTrialBalance: Record<string, TranslationEntry> = {
  "page.trialBalance.assetsHierarchy": {
    message: "Jerarquía de activos",
    description: "Title for assets hierarchy card",
  },
  "page.trialBalance.assetsHierarchyDescription": {
    message:
      "Representación visual de la composición de los activos de {ledgerName}",
    description: "Description for assets hierarchy visualization",
  },
  "page.trialBalance.equityHierarchy": {
    message: "Jerarquía de patrimonio",
    description: "Title for equity hierarchy card",
  },
  "page.trialBalance.equityHierarchyDescription": {
    message:
      "Representación visual de la composición del patrimonio de {ledgerName}",
    description: "Description for equity hierarchy visualization",
  },
  "page.trialBalance.expensesHierarchy": {
    message: "Jerarquía de gastos",
    description: "Title for expenses hierarchy card",
  },
  "page.trialBalance.expensesHierarchyDescription": {
    message:
      "Representación visual de la composición de los gastos de {ledgerName}",
    description: "Description for expenses hierarchy visualization",
  },
  "page.trialBalance.incomeHierarchy": {
    message: "Jerarquía de ingresos",
    description: "Title for income hierarchy card",
  },
  "page.trialBalance.incomeHierarchyDescription": {
    message:
      "Representación visual de la composición de los ingresos de {ledgerName}",
    description: "Description for income hierarchy visualization",
  },
  "page.trialBalance.liabilitiesHierarchy": {
    message: "Jerarquía de pasivos",
    description: "Title for liabilities hierarchy card",
  },
  "page.trialBalance.liabilitiesHierarchyDescription": {
    message:
      "Representación visual de la composición de los pasivos de {ledgerName}",
    description: "Description for liabilities hierarchy visualization",
  },
  "page.trialBalance.noData": {
    message:
      "No se encontraron datos de balance de comprobación para este libro mayor.",
    description: "Message when no trial balance data exists",
  },
  "page.trialBalance.overviewTitle": {
    message: "Balance de comprobación",
    description: "Title for trial balance overview section",
  },
  "page.trialBalance.overviewDescription": {
    message:
      "Vista general completa de todas las cuentas con sus saldos en todos los tipos de cuenta",
    description: "Description for trial balance overview",
  },
  "page.trialBalance.valuationAdjustment": {
    message: "Ajuste por valoración y conversión",
    description:
      "Trial balance summary row: what valuing holdings and currencies leaves unbalanced, so the roots net to zero",
  },
  "page.trialBalance.reconciliationAtCost": {
    message: "Diferencia de conciliación (al costo)",
    description:
      "Trial Balance reconciliation row when the report displays another valuation basis",
  },
  "page.trialBalance.roundingResidual": {
    message: "Diferencia de redondeo",
    description:
      "Trial balance summary row: the rounding the ledger's tolerance accepted when a transaction balanced only within it, so the roots net to zero",
  },
};

export default esTrialBalance;
