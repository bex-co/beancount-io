import enAccount from "../account/locales/en";
import enBalanceSheet from "../balance-sheet/locales/en";
import enCashFlow from "../cash-flow/locales/en";
import enIncomeStatement from "../income-statement/locales/en";
import enTrialBalance from "../trial-balance/locales/en";
import enOverview from "../overview/locales/en";
import enExport from "../export/locales/en";

const enReportsShared = {
  "page.reports.unrootedAccounts": {
    message:
      "This statement excludes accounts outside the main ledger’s root categories ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Units shown in chart",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  "page.reports.hierarchyListTitle": {
    message: "{sectionName} List",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "Visual representation of {ledgerName} {sectionName} composition",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.hierarchyListDescription": {
    message:
      "Detailed breakdown of {ledgerName} {sectionName} by account and commodity",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "Income vs Expenses",
    description: "Title for income vs expenses chart",
  },
};

const enReports = {
  ...enReportsShared,
  ...enAccount,
  ...enBalanceSheet,
  ...enCashFlow,
  ...enIncomeStatement,
  ...enTrialBalance,
  ...enOverview,
  ...enExport,
  "page.overview.starButton.starSuccess": {
    message: "Ledger starred successfully",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "Failed to star ledger",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Ledger unstarred successfully",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "Failed to unstar ledger",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default enReports;
