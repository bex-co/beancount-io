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
  "page.reports.assetsListTitle": {
    message: "Assets List",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message:
      "Detailed breakdown of assets in {ledgerName} by account and commodity",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Liabilities List",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message:
      "Detailed breakdown of liabilities in {ledgerName} by account and commodity",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Equity List",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Detailed breakdown of equity in {ledgerName} by account and commodity",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Income List",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message:
      "Detailed breakdown of income in {ledgerName} by account and commodity",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Expenses List",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message:
      "Detailed breakdown of expenses in {ledgerName} by account and commodity",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Operating Activities List",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Detailed breakdown of operating activities in {ledgerName} by account and commodity",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Investing Activities List",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Detailed breakdown of investing activities in {ledgerName} by account and commodity",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Financing Activities List",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Detailed breakdown of financing activities in {ledgerName} by account and commodity",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
