import ukAccount from "../account/locales/uk";
import ukBalanceSheet from "../balance-sheet/locales/uk";
import ukCashFlow from "../cash-flow/locales/uk";
import ukIncomeStatement from "../income-statement/locales/uk";
import ukTrialBalance from "../trial-balance/locales/uk";
import ukOverview from "../overview/locales/uk";
import ukExport from "../export/locales/uk";

const ukReportsShared = {
  "page.reports.hierarchyListDescription": {
    message:
      "Детальна розбивка {ledgerName} {sectionName} за рахунками та товарами",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "Список {sectionName}",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "Візуальне представлення складу {ledgerName} {sectionName}",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "Доходи проти витрат",
    description: "Title for income vs expenses chart",
  },
};

const ukReports = {
  "page.reports.unrootedAccounts": {
    message:
      "Цей звіт не включає рахунки поза кореневими категоріями головної книги ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Одиниці, показані на графіку",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...ukReportsShared,
  ...ukAccount,
  ...ukBalanceSheet,
  ...ukCashFlow,
  ...ukIncomeStatement,
  ...ukTrialBalance,
  ...ukOverview,
  ...ukExport,
  "page.overview.starButton.starSuccess": {
    message: "Леджер успішно знявся",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "Не вдалося позначити книгу зірочкою",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Леджер успішно зняв зірочку",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "Не вдалося зняти зірочку з книги",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default ukReports;
