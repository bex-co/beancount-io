import ukAccount from "../account/locales/uk";
import ukBalanceSheet from "../balance-sheet/locales/uk";
import ukCashFlow from "../cash-flow/locales/uk";
import ukIncomeStatement from "../income-statement/locales/uk";
import ukTrialBalance from "../trial-balance/locales/uk";
import ukOverview from "../overview/locales/uk";
import ukExport from "../export/locales/uk";

const ukReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Список активів",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message:
      "Детальний розподіл активів у {ledgerName} за рахунками та товарами",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Список зобов’язань",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message:
      "Детальний розподіл зобов’язань у {ledgerName} за рахунками та товарами",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Список власного капіталу",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Детальний розподіл власного капіталу у {ledgerName} за рахунками та товарами",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Список доходів",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message:
      "Детальний розподіл доходів у {ledgerName} за рахунками та товарами",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Список витрат",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message:
      "Детальний розподіл витрат у {ledgerName} за рахунками та товарами",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Список операційної діяльності",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Детальний розподіл операційної діяльності у {ledgerName} за рахунками та товарами",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Список інвестиційної діяльності",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Детальний розподіл інвестиційної діяльності у {ledgerName} за рахунками та товарами",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Список фінансової діяльності",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Детальний розподіл фінансової діяльності у {ledgerName} за рахунками та товарами",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
