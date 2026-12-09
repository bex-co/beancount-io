import ptAccount from "../account/locales/pt";
import ptBalanceSheet from "../balance-sheet/locales/pt";
import ptCashFlow from "../cash-flow/locales/pt";
import ptIncomeStatement from "../income-statement/locales/pt";
import ptTrialBalance from "../trial-balance/locales/pt";
import ptOverview from "../overview/locales/pt";
import ptExport from "../export/locales/pt";

const ptReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Lista de ativos",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message: "Detalhamento dos ativos de {ledgerName} por conta e commodity",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Lista de passivos",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message: "Detalhamento dos passivos de {ledgerName} por conta e commodity",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Lista de patrimônio líquido",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Detalhamento do patrimônio líquido de {ledgerName} por conta e commodity",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Lista de renda",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message: "Detalhamento da renda de {ledgerName} por conta e commodity",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Lista de despesas",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message: "Detalhamento das despesas de {ledgerName} por conta e commodity",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Lista de atividades operacionais",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Detalhamento das atividades operacionais de {ledgerName} por conta e commodity",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Lista de atividades de investimento",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Detalhamento das atividades de investimento de {ledgerName} por conta e commodity",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Lista de atividades de financiamento",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Detalhamento das atividades de financiamento de {ledgerName} por conta e commodity",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
