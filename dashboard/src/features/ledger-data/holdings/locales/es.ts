export interface TranslationEntry {
  message: string;
  description: string;
}

const esHoldings: Record<string, TranslationEntry> = {
  "page.holdings.column.acquisitionDate": {
    message: "Fecha de adquisición",
    description:
      "Holdings table column header: the date the lot was acquired (its cost date)",
  },
  "page.holdings.column.averageCost": {
    message: "Costo promedio",
    description:
      "Holdings by Currency table column header: book value divided by units, per unit",
  },
  "page.holdings.column.bookValue": {
    message: "Valor contable",
    description:
      "Holdings table column header: what the units cost in total (cost basis)",
  },
  "page.holdings.column.cost": {
    message: "Costo",
    description: "Holdings table column header: the lot's cost per unit",
  },
  "page.holdings.column.marketValue": {
    message: "Valor de mercado",
    description:
      "Holdings table column header: the units valued at the latest price",
  },
  "page.holdings.column.price": {
    message: "Precio",
    description:
      "Holdings table column header: the latest price per unit, from the ledger's price directives",
  },
  "page.holdings.column.units": {
    message: "Unidades",
    description:
      "Holdings table column header: the quantity held, with its commodity",
  },
  "page.holdings.column.unrealizedProfitPct": {
    message: "Ganancia no realizada (%)",
    description:
      "Holdings table column header: gain or loss of market value over book value, in percent",
  },
  "page.holdings.exportCsv": {
    message: "Exportar CSV",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "Tenencias",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "Tenencias por cuenta",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "Tenencias por moneda de costo",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "Tenencias por moneda",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message:
      "No hay precio para {pairs}, por lo que esas posiciones se valoran al costo.",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.percentageNotApplicable": {
    message: "No aplicable",
    description:
      "Accessible label for a holding's profit percentage when its basis is zero",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "No se obtuvieron datos de la consulta",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "No hay resultados de consulta disponibles",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "Resultado de consulta",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_one": {
    message: "{count} fila",
    description:
      "Count of result rows beside the Holdings table title (one form)",
  },
  "page.holdings.rowCount_many": {
    message: "{count} de filas",
    description:
      "Count of result rows beside the Holdings table title (many form)",
  },
  "page.holdings.rowCount_other": {
    message: "{count} filas",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "Tipo de resultado desconocido",
    description: "Error message for unrecognized result type",
  },
};

export default esHoldings;
