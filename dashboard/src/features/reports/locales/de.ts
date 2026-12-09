import deAccount from "../account/locales/de";
import deBalanceSheet from "../balance-sheet/locales/de";
import deCashFlow from "../cash-flow/locales/de";
import deIncomeStatement from "../income-statement/locales/de";
import deTrialBalance from "../trial-balance/locales/de";
import deOverview from "../overview/locales/de";
import deExport from "../export/locales/de";

const deReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Liste des Vermögens",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message:
      "Detaillierte Aufschlüsselung des Vermögens in {ledgerName} nach Konto und Rohstoff",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Liste der Verbindlichkeiten",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message:
      "Detaillierte Aufschlüsselung der Verbindlichkeiten in {ledgerName} nach Konto und Rohstoff",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Liste des Eigenkapitals",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Detaillierte Aufschlüsselung des Eigenkapitals in {ledgerName} nach Konto und Rohstoff",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Liste der Erträge",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message:
      "Detaillierte Aufschlüsselung der Erträge in {ledgerName} nach Konto und Rohstoff",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Liste der Aufwendungen",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message:
      "Detaillierte Aufschlüsselung der Aufwendungen in {ledgerName} nach Konto und Rohstoff",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Liste der betrieblichen Tätigkeit",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Detaillierte Aufschlüsselung der betrieblichen Tätigkeit in {ledgerName} nach Konto und Rohstoff",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Liste der Investitionstätigkeit",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Detaillierte Aufschlüsselung der Investitionstätigkeit in {ledgerName} nach Konto und Rohstoff",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Liste der Finanzierungstätigkeit",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Detaillierte Aufschlüsselung der Finanzierungstätigkeit in {ledgerName} nach Konto und Rohstoff",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
