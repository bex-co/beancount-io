import skAccount from "../account/locales/sk";
import skBalanceSheet from "../balance-sheet/locales/sk";
import skCashFlow from "../cash-flow/locales/sk";
import skIncomeStatement from "../income-statement/locales/sk";
import skTrialBalance from "../trial-balance/locales/sk";
import skOverview from "../overview/locales/sk";
import skExport from "../export/locales/sk";

const skReportsShared = {
  "page.reports.hierarchyListDescription": {
    message: "Podrobný rozpis {ledgerName} {sectionName} podľa účtu a komodity",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "Zoznam {sectionName}",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "Vizuálne znázornenie zloženia {ledgerName} {sectionName}",
    description:
      "Description for hierarchy visualization with dynamic section name",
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
