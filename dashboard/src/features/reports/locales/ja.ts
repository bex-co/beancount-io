import jaAccount from "../account/locales/ja";
import jaBalanceSheet from "../balance-sheet/locales/ja";
import jaCashFlow from "../cash-flow/locales/ja";
import jaIncomeStatement from "../income-statement/locales/ja";
import jaTrialBalance from "../trial-balance/locales/ja";
import jaOverview from "../overview/locales/ja";
import jaExport from "../export/locales/ja";

const jaReportsShared = {
  "page.reports.assetsListTitle": {
    message: "資産一覧",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message: "{ledgerName}の資産を勘定科目と商品別に表示します",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "負債一覧",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message: "{ledgerName}の負債を勘定科目と商品別に表示します",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "純資産一覧",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message: "{ledgerName}の純資産を勘定科目と商品別に表示します",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "収入一覧",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message: "{ledgerName}の収入を勘定科目と商品別に表示します",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "費用一覧",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message: "{ledgerName}の費用を勘定科目と商品別に表示します",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "営業活動一覧",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message: "{ledgerName}の営業活動を勘定科目と商品別に表示します",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "投資活動一覧",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message: "{ledgerName}の投資活動を勘定科目と商品別に表示します",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "財務活動一覧",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message: "{ledgerName}の財務活動を勘定科目と商品別に表示します",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
