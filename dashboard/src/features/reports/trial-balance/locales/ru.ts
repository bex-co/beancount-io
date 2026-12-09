export interface TranslationEntry {
  message: string;
  description: string;
}

const ruTrialBalance: Record<string, TranslationEntry> = {
  "page.trialBalance.assetsHierarchy": {
    message: "Иерархия активов",
    description: "Title for assets hierarchy card",
  },
  "page.trialBalance.assetsHierarchyDescription": {
    message: "Визуальное представление состава активов в {ledgerName}",
    description: "Description for assets hierarchy visualization",
  },
  "page.trialBalance.equityHierarchy": {
    message: "Иерархия капитала",
    description: "Title for equity hierarchy card",
  },
  "page.trialBalance.equityHierarchyDescription": {
    message:
      "Визуальное представление состава собственного капитала в {ledgerName}",
    description: "Description for equity hierarchy visualization",
  },
  "page.trialBalance.expensesHierarchy": {
    message: "Иерархия расходов",
    description: "Title for expenses hierarchy card",
  },
  "page.trialBalance.expensesHierarchyDescription": {
    message: "Визуальное представление состава расходов в {ledgerName}",
    description: "Description for expenses hierarchy visualization",
  },
  "page.trialBalance.incomeHierarchy": {
    message: "Иерархия доходов",
    description: "Title for income hierarchy card",
  },
  "page.trialBalance.incomeHierarchyDescription": {
    message: "Визуальное представление состава доходов в {ledgerName}",
    description: "Description for income hierarchy visualization",
  },
  "page.trialBalance.liabilitiesHierarchy": {
    message: "Иерархия обязательств",
    description: "Title for liabilities hierarchy card",
  },
  "page.trialBalance.liabilitiesHierarchyDescription": {
    message: "Визуальное представление состава обязательств в {ledgerName}",
    description: "Description for liabilities hierarchy visualization",
  },
  "page.trialBalance.noData": {
    message:
      "Данные оборотно-сальдовой ведомости не найдены для этой главной книги.",
    description: "Message when no trial balance data exists",
  },
  "page.trialBalance.overviewTitle": {
    message: "Оборотно-сальдовая ведомость",
    description: "Title for trial balance overview section",
  },
  "page.trialBalance.overviewDescription": {
    message: "Полный обзор всех счетов с балансами по всем типам счетов",
    description: "Description for trial balance overview",
  },
  "page.trialBalance.valuationAdjustment": {
    message: "Корректировка переоценки и пересчёта валют",
    description:
      "Trial balance summary row: what valuing holdings and currencies leaves unbalanced, so the roots net to zero",
  },
  "page.trialBalance.reconciliationAtCost": {
    message: "Разница сверки (по себестоимости)",
    description:
      "Trial Balance reconciliation row when the report displays another valuation basis",
  },
  "page.trialBalance.roundingResidual": {
    message: "Разница округления",
    description:
      "Trial balance summary row: the rounding the ledger's tolerance accepted when a transaction balanced only within it, so the roots net to zero",
  },
};

export default ruTrialBalance;
