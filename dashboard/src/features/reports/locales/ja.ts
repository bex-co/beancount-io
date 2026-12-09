import jaAccount from "../account/locales/ja";
import jaBalanceSheet from "../balance-sheet/locales/ja";
import jaCashFlow from "../cash-flow/locales/ja";
import jaIncomeStatement from "../income-statement/locales/ja";
import jaTrialBalance from "../trial-balance/locales/ja";
import jaOverview from "../overview/locales/ja";
import jaExport from "../export/locales/ja";

const jaReportsShared = {
  "page.reports.hierarchyListDescription": {
    message: "{ledgerName}の{sectionName}の勘定科目・商品別の詳細内訳",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "{sectionName}リスト",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "{ledgerName}の{sectionName}構成の視覚的表示",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "収入対費用",
    description: "Title for income vs expenses chart",
  },
};

const jaReports = {
  "page.reports.unrootedAccounts": {
    message:
      "この財務諸表には、メイン台帳のルート分類に属さない勘定科目（{accounts}）は含まれません。",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "グラフに表示する単位",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...jaReportsShared,
  ...jaAccount,
  ...jaBalanceSheet,
  ...jaCashFlow,
  ...jaIncomeStatement,
  ...jaTrialBalance,
  ...jaOverview,
  ...jaExport,
  "page.overview.starButton.starSuccess": {
    message: "元帳にスターが付けられました",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "元帳にスターを付けることができませんでした",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "元帳のスターが正常に解除されました",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "元帳のスターを外すことができませんでした",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default jaReports;
