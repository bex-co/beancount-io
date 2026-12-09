import caAccount from "../account/locales/ca";
import caBalanceSheet from "../balance-sheet/locales/ca";
import caCashFlow from "../cash-flow/locales/ca";
import caIncomeStatement from "../income-statement/locales/ca";
import caTrialBalance from "../trial-balance/locales/ca";
import caOverview from "../overview/locales/ca";
import caExport from "../export/locales/ca";

const caReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Llista d'actius",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message:
      "Desglossament detallat d'actius de {ledgerName} per compte i matèria primera",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Llista de passius",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message:
      "Desglossament detallat de passius de {ledgerName} per compte i matèria primera",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Llista dels fons propis",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Desglossament detallat dels fons propis de {ledgerName} per compte i matèria primera",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Llista d'ingressos",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message:
      "Desglossament detallat d'ingressos de {ledgerName} per compte i matèria primera",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Llista de despeses",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message:
      "Desglossament detallat de despeses de {ledgerName} per compte i matèria primera",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Llista d'activitats operatives",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Desglossament detallat d'activitats operatives de {ledgerName} per compte i matèria primera",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Llista d'activitats d'inversió",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Desglossament detallat d'activitats d'inversió de {ledgerName} per compte i matèria primera",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Llista d'activitats de finançament",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Desglossament detallat d'activitats de finançament de {ledgerName} per compte i matèria primera",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeVsExpenses": {
    message: "Ingressos vs despeses",
    description: "Title for income vs expenses chart",
  },
};

const caReports = {
  "page.reports.unrootedAccounts": {
    message:
      "Aquest estat exclou els comptes que queden fora de les categories principals del llibre major ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Unitats que es mostren al gràfic",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...caReportsShared,
  ...caAccount,
  ...caBalanceSheet,
  ...caCashFlow,
  ...caIncomeStatement,
  ...caTrialBalance,
  ...caOverview,
  ...caExport,
  "page.overview.starButton.starSuccess": {
    message: "Ledger s'ha destacat correctament",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "No s'ha pogut destacar el llibre major",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Ledger s'ha desmarcat correctament",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "No s'ha pogut desmarcar el llibre major",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default caReports;
