import ruAccount from "../account/locales/ru";
import ruBalanceSheet from "../balance-sheet/locales/ru";
import ruCashFlow from "../cash-flow/locales/ru";
import ruIncomeStatement from "../income-statement/locales/ru";
import ruTrialBalance from "../trial-balance/locales/ru";
import ruOverview from "../overview/locales/ru";
import ruExport from "../export/locales/ru";

const ruReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Список активов",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message: "Подробная разбивка активов в {ledgerName} по счетам и товарам",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Список обязательств",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message:
      "Подробная разбивка обязательств в {ledgerName} по счетам и товарам",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Список собственного капитала",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Подробная разбивка собственного капитала в {ledgerName} по счетам и товарам",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Список доходов",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message: "Подробная разбивка доходов в {ledgerName} по счетам и товарам",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Список расходов",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message: "Подробная разбивка расходов в {ledgerName} по счетам и товарам",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Список операционной деятельности",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Подробная разбивка операционной деятельности в {ledgerName} по счетам и товарам",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Список инвестиционной деятельности",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Подробная разбивка инвестиционной деятельности в {ledgerName} по счетам и товарам",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Список финансовой деятельности",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Подробная разбивка финансовой деятельности в {ledgerName} по счетам и товарам",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
