import bgAccount from "../account/locales/bg";
import bgBalanceSheet from "../balance-sheet/locales/bg";
import bgCashFlow from "../cash-flow/locales/bg";
import bgIncomeStatement from "../income-statement/locales/bg";
import bgTrialBalance from "../trial-balance/locales/bg";
import bgOverview from "../overview/locales/bg";
import bgExport from "../export/locales/bg";

const bgReportsShared = {
  "page.reports.hierarchyListDescription": {
    message:
      "Подробна разбивка на {ledgerName} {sectionName} по сметка и стока",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "Списък {sectionName}",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "Визуално представяне на състава на {ledgerName} {sectionName}",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "Доходи срещу разходи",
    description: "Title for income vs expenses chart",
  },
};

const bgReports = {
  "page.reports.unrootedAccounts": {
    message:
      "Този отчет не включва сметките извън кореновите категории на основната счетоводна книга ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Единици, показани в диаграмата",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...bgReportsShared,
  ...bgAccount,
  ...bgBalanceSheet,
  ...bgCashFlow,
  ...bgIncomeStatement,
  ...bgTrialBalance,
  ...bgOverview,
  ...bgExport,
  "page.overview.starButton.starSuccess": {
    message: "Книгата е добавена в любими",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "Неуспешно добавяне на книгата в любими",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Книгата е премахната от любими",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "Неуспешно премахване на книгата от любими",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default bgReports;
