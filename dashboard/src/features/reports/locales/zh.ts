import zhAccount from "../account/locales/zh";
import zhBalanceSheet from "../balance-sheet/locales/zh";
import zhCashFlow from "../cash-flow/locales/zh";
import zhIncomeStatement from "../income-statement/locales/zh";
import zhTrialBalance from "../trial-balance/locales/zh";
import zhOverview from "../overview/locales/zh";
import zhExport from "../export/locales/zh";

const zhReportsShared = {
  "page.reports.hierarchyListDescription": {
    message: "{ledgerName}{sectionName}的详细分解，按账户和商品列示",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "{sectionName}列表",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "{ledgerName}{sectionName}组成的可视化表示",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "收入与支出",
    description: "Title for income vs expenses chart",
  },
};

const zhReports = {
  "page.reports.unrootedAccounts": {
    message: "此报表不包含主账本根类别之外的账户（{accounts}）。",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "图表中显示的单位",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...zhReportsShared,
  ...zhAccount,
  ...zhBalanceSheet,
  ...zhCashFlow,
  ...zhIncomeStatement,
  ...zhTrialBalance,
  ...zhOverview,
  ...zhExport,
  "page.overview.starButton.starSuccess": {
    message: "已将账本加入收藏",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "未能将账本加入收藏",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "已将账本移出收藏",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "未能将账本移出收藏",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default zhReports;
