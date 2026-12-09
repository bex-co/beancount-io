import deAccount from "../account/locales/de";
import deBalanceSheet from "../balance-sheet/locales/de";
import deCashFlow from "../cash-flow/locales/de";
import deIncomeStatement from "../income-statement/locales/de";
import deTrialBalance from "../trial-balance/locales/de";
import deOverview from "../overview/locales/de";
import deExport from "../export/locales/de";

const deReportsShared = {
  "page.reports.hierarchyListDescription": {
    message:
      "Detaillierte Aufschlüsselung {ledgerName} {sectionName} nach Konto und Rohstoff",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "{sectionName} Liste",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "Visuelle Darstellung {ledgerName} {sectionName}-Zusammensetzung",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "Erträge vs. Aufwendungen",
    description: "Title for income vs expenses chart",
  },
};

const deReports = {
  "page.reports.unrootedAccounts": {
    message:
      "Dieser Bericht lässt Konten außerhalb der obersten Kontogruppen des Hauptbuchs aus ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Im Diagramm angezeigte Einheiten",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...deReportsShared,
  ...deAccount,
  ...deBalanceSheet,
  ...deCashFlow,
  ...deIncomeStatement,
  ...deTrialBalance,
  ...deOverview,
  ...deExport,
  "page.overview.starButton.starSuccess": {
    message: "Hauptbuch mit Stern versehen",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "Hauptbuch konnte nicht mit Stern versehen werden",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Stern vom Hauptbuch entfernt",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "Stern konnte nicht vom Hauptbuch entfernt werden",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default deReports;
