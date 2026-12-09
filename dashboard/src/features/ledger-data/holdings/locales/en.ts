export interface TranslationEntry {
  message: string;
  description: string;
}

const enHoldings: Record<string, TranslationEntry> = {
  "page.holdings.column.acquisitionDate": {
    message: "Acquisition Date",
    description:
      "Holdings table column header: the date the lot was acquired (its cost date)",
  },
  "page.holdings.column.averageCost": {
    message: "Average Cost",
    description:
      "Holdings by Currency table column header: book value divided by units, per unit",
  },
  "page.holdings.column.bookValue": {
    message: "Book Value",
    description:
      "Holdings table column header: what the units cost in total (cost basis)",
  },
  "page.holdings.column.cost": {
    message: "Cost",
    description: "Holdings table column header: the lot's cost per unit",
  },
  "page.holdings.column.marketValue": {
    message: "Market Value",
    description:
      "Holdings table column header: the units valued at the latest price",
  },
  "page.holdings.column.price": {
    message: "Price",
    description:
      "Holdings table column header: the latest price per unit, from the ledger's price directives",
  },
  "page.holdings.column.units": {
    message: "Units",
    description:
      "Holdings table column header: the quantity held, with its commodity",
  },
  "page.holdings.column.unrealizedProfitPct": {
    message: "Unrealized Profit (%)",
    description:
      "Holdings table column header: gain or loss of market value over book value, in percent",
  },
  "page.holdings.exportCsv": {
    message: "Export CSV",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "Holdings",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "Holdings by Account",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "Holdings by Cost Currency",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "Holdings by Currency",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message: "No price for {pairs}, so those holdings are valued at cost.",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.percentageNotApplicable": {
    message: "Not applicable",
    description:
      "Accessible label for a holding's profit percentage when its basis is zero",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "No data returned from query",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "No query results available",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "Query Result",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_one": {
    message: "{count} row",
    description:
      "Count of result rows beside the Holdings table title (one form)",
  },
  "page.holdings.rowCount_other": {
    message: "{count} rows",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "Unknown result type",
    description: "Error message for unrecognized result type",
  },
};

export default enHoldings;
