import esAccount from "../account/locales/es";
import esBalanceSheet from "../balance-sheet/locales/es";
import esCashFlow from "../cash-flow/locales/es";
import esIncomeStatement from "../income-statement/locales/es";
import esTrialBalance from "../trial-balance/locales/es";
import esOverview from "../overview/locales/es";
import esExport from "../export/locales/es";

const esReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Lista de activos",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message:
      "Desglose detallado de los activos de {ledgerName} por cuenta y materia prima",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Lista de pasivos",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message:
      "Desglose detallado de los pasivos de {ledgerName} por cuenta y materia prima",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Lista de patrimonio",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Desglose detallado del patrimonio de {ledgerName} por cuenta y materia prima",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Lista de ingresos",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message:
      "Desglose detallado de los ingresos de {ledgerName} por cuenta y materia prima",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Lista de gastos",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message:
      "Desglose detallado de los gastos de {ledgerName} por cuenta y materia prima",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Lista de actividades operativas",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Desglose detallado de las actividades operativas de {ledgerName} por cuenta y materia prima",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Lista de actividades de inversión",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Desglose detallado de las actividades de inversión de {ledgerName} por cuenta y materia prima",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Lista de actividades de financiación",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Desglose detallado de las actividades de financiación de {ledgerName} por cuenta y materia prima",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
