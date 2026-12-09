import frAccount from "../account/locales/fr";
import frBalanceSheet from "../balance-sheet/locales/fr";
import frCashFlow from "../cash-flow/locales/fr";
import frIncomeStatement from "../income-statement/locales/fr";
import frTrialBalance from "../trial-balance/locales/fr";
import frOverview from "../overview/locales/fr";
import frExport from "../export/locales/fr";

const frReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Liste des actifs",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message:
      "Répartition détaillée des actifs de {ledgerName} par compte et matière première",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Liste des passifs",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message:
      "Répartition détaillée des passifs de {ledgerName} par compte et matière première",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Liste des capitaux propres",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Répartition détaillée des capitaux propres de {ledgerName} par compte et matière première",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Liste des revenus",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message:
      "Répartition détaillée des revenus de {ledgerName} par compte et matière première",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Liste des dépenses",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message:
      "Répartition détaillée des dépenses de {ledgerName} par compte et matière première",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Liste des activités opérationnelles",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Répartition détaillée des activités opérationnelles de {ledgerName} par compte et matière première",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Liste des activités d’investissement",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Répartition détaillée des activités d’investissement de {ledgerName} par compte et matière première",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Liste des activités de financement",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Répartition détaillée des activités de financement de {ledgerName} par compte et matière première",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeVsExpenses": {
    message: "Revenus vs dépenses",
    description: "Title for income vs expenses chart",
  },
};

const frReports = {
  "page.reports.unrootedAccounts": {
    message:
      "Cet état exclut les comptes en dehors des catégories racines du grand livre principal ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Unités affichées dans le graphique",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...frReportsShared,
  ...frAccount,
  ...frBalanceSheet,
  ...frCashFlow,
  ...frIncomeStatement,
  ...frTrialBalance,
  ...frOverview,
  ...frExport,
  "page.overview.starButton.starSuccess": {
    message: "Ledger a été joué avec succès",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "Échec de la mise en vedette du grand livre",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Ledger a été supprimé des favoris avec succès",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "Échec de la désactivation du grand livre",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default frReports;
