import esAccount from "../account/locales/es";
import esBalanceSheet from "../balance-sheet/locales/es";
import esCashFlow from "../cash-flow/locales/es";
import esIncomeStatement from "../income-statement/locales/es";
import esTrialBalance from "../trial-balance/locales/es";
import esOverview from "../overview/locales/es";
import esExport from "../export/locales/es";

const esReportsShared = {
  "page.reports.hierarchyListDescription": {
    message:
      "Desglose detallado de {ledgerName} {sectionName} por cuenta y materia prima",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "Lista de {sectionName}",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message:
      "Representación visual de la composición de {ledgerName} {sectionName}",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "Ingresos vs gastos",
    description: "Title for income vs expenses chart",
  },
};

const esReports = {
  "page.reports.unrootedAccounts": {
    message:
      "Este estado excluye las cuentas que están fuera de las categorías raíz del libro mayor principal ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Unidades que se muestran en el gráfico",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...esReportsShared,
  ...esAccount,
  ...esBalanceSheet,
  ...esCashFlow,
  ...esIncomeStatement,
  ...esTrialBalance,
  ...esOverview,
  ...esExport,
  "page.overview.starButton.starSuccess": {
    message: "Ledger protagonizó con éxito",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "No se pudo iniciar el libro mayor",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Libro mayor eliminado exitosamente",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "No se pudo quitar el estrella del libro mayor",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default esReports;
