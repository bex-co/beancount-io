import zhAccount from "../account/locales/zh";
import zhBalanceSheet from "../balance-sheet/locales/zh";
import zhCashFlow from "../cash-flow/locales/zh";
import zhIncomeStatement from "../income-statement/locales/zh";
import zhTrialBalance from "../trial-balance/locales/zh";
import zhOverview from "../overview/locales/zh";
import zhExport from "../export/locales/zh";

const zhReportsShared = {
  "page.reports.assetsListTitle": {
    message: "资产列表",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message: "按账户和商品列出 {ledgerName} 的资产明细",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "负债列表",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message: "按账户和商品列出 {ledgerName} 的负债明细",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "权益列表",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message: "按账户和商品列出 {ledgerName} 的权益明细",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "收入列表",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message: "按账户和商品列出 {ledgerName} 的收入明细",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "开支列表",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message: "按账户和商品列出 {ledgerName} 的开支明细",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "经营活动列表",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message: "按账户和商品列出 {ledgerName} 的经营活动明细",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "投资活动列表",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message: "按账户和商品列出 {ledgerName} 的投资活动明细",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "筹资活动列表",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message: "按账户和商品列出 {ledgerName} 的筹资活动明细",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
