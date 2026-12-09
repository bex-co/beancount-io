import skAccount from "../account/locales/sk";
import skBalanceSheet from "../balance-sheet/locales/sk";
import skCashFlow from "../cash-flow/locales/sk";
import skIncomeStatement from "../income-statement/locales/sk";
import skTrialBalance from "../trial-balance/locales/sk";
import skOverview from "../overview/locales/sk";
import skExport from "../export/locales/sk";

const skReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Zoznam aktív",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message:
      "Podrobný rozpis aktív v účtovnej knihe {ledgerName} podľa účtu a komodity",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Zoznam pasív",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message:
      "Podrobný rozpis pasív v účtovnej knihe {ledgerName} podľa účtu a komodity",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Zoznam vlastného imania",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Podrobný rozpis vlastného imania v účtovnej knihe {ledgerName} podľa účtu a komodity",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Zoznam príjmov",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message:
      "Podrobný rozpis príjmov v účtovnej knihe {ledgerName} podľa účtu a komodity",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Zoznam výdavkov",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message:
      "Podrobný rozpis výdavkov v účtovnej knihe {ledgerName} podľa účtu a komodity",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Zoznam prevádzkovej činnosti",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Podrobný rozpis prevádzkovej činnosti v účtovnej knihe {ledgerName} podľa účtu a komodity",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Zoznam investičnej činnosti",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Podrobný rozpis investičnej činnosti v účtovnej knihe {ledgerName} podľa účtu a komodity",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Zoznam finančnej činnosti",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Podrobný rozpis finančnej činnosti v účtovnej knihe {ledgerName} podľa účtu a komodity",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeVsExpenses": {
    message: "Príjmy vs výdavky",
    description: "Title for income vs expenses chart",
  },
};

const skReports = {
  "page.reports.unrootedAccounts": {
    message:
      "Tento výkaz nezahŕňa účty mimo koreňových skupín hlavnej účtovnej knihy ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Jednotky zobrazené v grafe",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...skReportsShared,
  ...skAccount,
  ...skBalanceSheet,
  ...skCashFlow,
  ...skIncomeStatement,
  ...skTrialBalance,
  ...skOverview,
  ...skExport,
  "page.overview.starButton.starSuccess": {
    message: "Ledger bol úspešne označený hviezdičkou",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "Nepodarilo sa označiť knihu hviezdičkou",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Účtovná kniha bola úspešne odstránená hviezdičkou",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "Zrušenie účtovnej knihy hviezdičkou zlyhalo",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default skReports;
