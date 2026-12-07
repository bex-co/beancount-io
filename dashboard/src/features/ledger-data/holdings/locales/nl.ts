export interface TranslationEntry {
  message: string;
  description: string;
}

const nlHoldings: Record<string, TranslationEntry> = {
  "page.holdings.exportCsv": {
    message: "CSV exporteren",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "Bezittingen",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "Bezittingen per rekening",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "Bezittingen per kostenvaluta",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "Bezittingen per valuta",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message:
      "Geen prijs voor {pairs}, dus die posities worden tegen kostprijs gewaardeerd.",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "Geen gegevens geretourneerd door query",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "Geen query resultaten beschikbaar",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "Query resultaat",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_one": {
    message: "{count} rij",
    description:
      "Count of result rows beside the Holdings table title (one form)",
  },
  "page.holdings.rowCount_other": {
    message: "{count} rijen",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "Onbekend resultaattype",
    description: "Error message for unrecognized result type",
  },
};

export default nlHoldings;
