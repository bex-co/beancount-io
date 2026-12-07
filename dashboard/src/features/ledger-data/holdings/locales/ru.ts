export interface TranslationEntry {
  message: string;
  description: string;
}

const ruHoldings: Record<string, TranslationEntry> = {
  "page.holdings.exportCsv": {
    message: "Экспорт CSV",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "Владения",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "Активы по счетам",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "Активы по валюте затрат",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "Активы по валюте",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message:
      "Нет цены для {pairs}, поэтому эти активы оценены по себестоимости.",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "Запрос не вернул данных",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "Результаты запроса недоступны",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "Результат запроса",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_one": {
    message: "{count} строка",
    description:
      "Count of result rows beside the Holdings table title (one form)",
  },
  "page.holdings.rowCount_few": {
    message: "{count} строки",
    description:
      "Count of result rows beside the Holdings table title (few form)",
  },
  "page.holdings.rowCount_many": {
    message: "{count} строк",
    description:
      "Count of result rows beside the Holdings table title (many form)",
  },
  "page.holdings.rowCount_other": {
    message: "{count} строки",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "Неизвестный тип результата",
    description: "Error message for unrecognized result type",
  },
};

export default ruHoldings;
