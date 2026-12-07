export interface TranslationEntry {
  message: string;
  description: string;
}

const skHoldings: Record<string, TranslationEntry> = {
  "page.holdings.exportCsv": {
    message: "Exportovať CSV",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "Portfólio",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "Portfólio podľa účtu",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "Portfólio podľa obstarávacej meny",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "Portfólio podľa meny",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message:
      "Pre {pairs} nie je cena, preto sú tieto podiely ocenené obstarávacou cenou.",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "Dotaz nevrátil žiadne údaje",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "Žiadne výsledky dotazu nie sú k dispozícii",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "Výsledok dotazu",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_one": {
    message: "{count} riadok",
    description:
      "Count of result rows beside the Holdings table title (one form)",
  },
  "page.holdings.rowCount_few": {
    message: "{count} riadky",
    description:
      "Count of result rows beside the Holdings table title (few form)",
  },
  "page.holdings.rowCount_many": {
    message: "{count} riadka",
    description:
      "Count of result rows beside the Holdings table title (many form)",
  },
  "page.holdings.rowCount_other": {
    message: "{count} riadkov",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "Neznámy typ výsledku",
    description: "Error message for unrecognized result type",
  },
};

export default skHoldings;
