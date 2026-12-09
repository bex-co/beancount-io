import ptAccount from "../account/locales/pt";
import ptBalanceSheet from "../balance-sheet/locales/pt";
import ptCashFlow from "../cash-flow/locales/pt";
import ptIncomeStatement from "../income-statement/locales/pt";
import ptTrialBalance from "../trial-balance/locales/pt";
import ptOverview from "../overview/locales/pt";
import ptExport from "../export/locales/pt";

const ptReportsShared = {
  "page.reports.hierarchyListDescription": {
    message: "Detalhamento de {ledgerName} {sectionName} por conta e commodity",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "Lista {sectionName}",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "Representação visual da composição de {ledgerName} {sectionName}",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "Renda vs despesas",
    description: "Title for income vs expenses chart",
  },
};

const ptReports = {
  "page.reports.unrootedAccounts": {
    message:
      "Este demonstrativo exclui as contas que não pertencem às categorias principais do livro-razão ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Unidades exibidas no gráfico",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...ptReportsShared,
  ...ptAccount,
  ...ptBalanceSheet,
  ...ptCashFlow,
  ...ptIncomeStatement,
  ...ptTrialBalance,
  ...ptOverview,
  ...ptExport,
  "page.overview.starButton.starSuccess": {
    message: "Ledger estrelou com sucesso",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "Falha ao marcar com estrela o razão",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Razão sem estrela com sucesso",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "Falha ao desmarcar o razão",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default ptReports;
