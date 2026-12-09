export interface TranslationEntry {
  message: string;
  description: string;
}

const ptHoldings: Record<string, TranslationEntry> = {
  "page.holdings.column.acquisitionDate": {
    message: "Data de aquisição",
    description:
      "Holdings table column header: the date the lot was acquired (its cost date)",
  },
  "page.holdings.column.averageCost": {
    message: "Custo médio",
    description:
      "Holdings by Currency table column header: book value divided by units, per unit",
  },
  "page.holdings.column.bookValue": {
    message: "Valor contábil",
    description:
      "Holdings table column header: what the units cost in total (cost basis)",
  },
  "page.holdings.column.cost": {
    message: "Custo",
    description: "Holdings table column header: the lot's cost per unit",
  },
  "page.holdings.column.marketValue": {
    message: "Valor de mercado",
    description:
      "Holdings table column header: the units valued at the latest price",
  },
  "page.holdings.column.price": {
    message: "Preço",
    description:
      "Holdings table column header: the latest price per unit, from the ledger's price directives",
  },
  "page.holdings.column.units": {
    message: "Unidades",
    description:
      "Holdings table column header: the quantity held, with its commodity",
  },
  "page.holdings.column.unrealizedProfitPct": {
    message: "Lucro não realizado (%)",
    description:
      "Holdings table column header: gain or loss of market value over book value, in percent",
  },
  "page.holdings.exportCsv": {
    message: "Exportar CSV",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "Participações",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "Participações por conta",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "Participações por moeda de custo",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "Participações por moeda",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message:
      "Não há preço para {pairs}, por isso essas posições são avaliadas pelo custo.",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.percentageNotApplicable": {
    message: "Não aplicável",
    description:
      "Accessible label for a holding's profit percentage when its basis is zero",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "Nenhum dado retornado da consulta",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "Nenhum resultado de consulta disponível",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "Resultado da consulta",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_one": {
    message: "{count} linha",
    description:
      "Count of result rows beside the Holdings table title (one form)",
  },
  "page.holdings.rowCount_many": {
    message: "{count} de linhas",
    description:
      "Count of result rows beside the Holdings table title (many form)",
  },
  "page.holdings.rowCount_other": {
    message: "{count} linhas",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "Tipo de resultado desconhecido",
    description: "Error message for unrecognized result type",
  },
};

export default ptHoldings;
