import ruAccount from "../account/locales/ru";
import ruBalanceSheet from "../balance-sheet/locales/ru";
import ruCashFlow from "../cash-flow/locales/ru";
import ruIncomeStatement from "../income-statement/locales/ru";
import ruTrialBalance from "../trial-balance/locales/ru";
import ruOverview from "../overview/locales/ru";
import ruExport from "../export/locales/ru";

const ruReportsShared = {
  "page.reports.hierarchyListDescription": {
    message:
      "Подробная разбивка {ledgerName} {sectionName} по счетам и товарам",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "Список {sectionName}",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "Визуальное представление состава {ledgerName} {sectionName}",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "Доход vs Expenses",
    description: "Title for income vs expenses chart",
  },
};

const ruReports = {
  "page.reports.unrootedAccounts": {
    message:
      "В этот отчёт не входят счета вне корневых категорий основной книги учёта ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Единицы на графике",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...ruReportsShared,
  ...ruAccount,
  ...ruBalanceSheet,
  ...ruCashFlow,
  ...ruIncomeStatement,
  ...ruTrialBalance,
  ...ruOverview,
  ...ruExport,
  "page.overview.starButton.starSuccess": {
    message: "Книга добавлена в избранное",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "Не удалось добавить книгу в избранное",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Книга удалена из избранного",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "Не удалось удалить книгу из избранного",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default ruReports;
