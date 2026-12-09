import frAccount from "../account/locales/fr";
import frBalanceSheet from "../balance-sheet/locales/fr";
import frCashFlow from "../cash-flow/locales/fr";
import frIncomeStatement from "../income-statement/locales/fr";
import frTrialBalance from "../trial-balance/locales/fr";
import frOverview from "../overview/locales/fr";
import frExport from "../export/locales/fr";

const frReportsShared = {
  "page.reports.hierarchyListDescription": {
    message:
      "Répartition détaillée de {ledgerName} {sectionName} par compte et matière première",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "Liste {sectionName}",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message:
      "Représentation visuelle de la composition de {ledgerName} {sectionName}",
    description:
      "Description for hierarchy visualization with dynamic section name",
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
