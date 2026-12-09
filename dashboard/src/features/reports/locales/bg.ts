import bgAccount from "../account/locales/bg";
import bgBalanceSheet from "../balance-sheet/locales/bg";
import bgCashFlow from "../cash-flow/locales/bg";
import bgIncomeStatement from "../income-statement/locales/bg";
import bgTrialBalance from "../trial-balance/locales/bg";
import bgOverview from "../overview/locales/bg";
import bgExport from "../export/locales/bg";

const bgReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Списък на активите",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message: "Подробна разбивка на активите в {ledgerName} по сметка и стока",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Списък на пасивите",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message: "Подробна разбивка на пасивите в {ledgerName} по сметка и стока",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Списък на собствения капитал",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Подробна разбивка на собствения капитал в {ledgerName} по сметка и стока",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Списък на доходите",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message: "Подробна разбивка на доходите в {ledgerName} по сметка и стока",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Списък на разходите",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message: "Подробна разбивка на разходите в {ledgerName} по сметка и стока",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Списък на оперативната дейност",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Подробна разбивка на оперативната дейност в {ledgerName} по сметка и стока",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Списък на инвестиционната дейност",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Подробна разбивка на инвестиционната дейност в {ledgerName} по сметка и стока",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Списък на финансовата дейност",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Подробна разбивка на финансовата дейност в {ledgerName} по сметка и стока",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
