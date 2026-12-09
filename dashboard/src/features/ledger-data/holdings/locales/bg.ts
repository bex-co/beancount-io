export interface TranslationEntry {
  message: string;
  description: string;
}

const bgHoldings: Record<string, TranslationEntry> = {
  "page.holdings.column.acquisitionDate": {
    message: "Дата на придобиване",
    description:
      "Holdings table column header: the date the lot was acquired (its cost date)",
  },
  "page.holdings.column.averageCost": {
    message: "Средна себестойност",
    description:
      "Holdings by Currency table column header: book value divided by units, per unit",
  },
  "page.holdings.column.bookValue": {
    message: "Балансова стойност",
    description:
      "Holdings table column header: what the units cost in total (cost basis)",
  },
  "page.holdings.column.cost": {
    message: "Себестойност",
    description: "Holdings table column header: the lot's cost per unit",
  },
  "page.holdings.column.marketValue": {
    message: "Пазарна стойност",
    description:
      "Holdings table column header: the units valued at the latest price",
  },
  "page.holdings.column.price": {
    message: "Цена",
    description:
      "Holdings table column header: the latest price per unit, from the ledger's price directives",
  },
  "page.holdings.column.units": {
    message: "Единици",
    description:
      "Holdings table column header: the quantity held, with its commodity",
  },
  "page.holdings.column.unrealizedProfitPct": {
    message: "Нереализирана печалба (%)",
    description:
      "Holdings table column header: gain or loss of market value over book value, in percent",
  },
  "page.holdings.exportCsv": {
    message: "Експорт в CSV",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "Притежания",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "Активи по сметка",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "Активи по валута на цена",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "Активи по валута",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message:
      "Няма цена за {pairs}, затова тези позиции са оценени по себестойност.",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.percentageNotApplicable": {
    message: "Не е приложимо",
    description:
      "Accessible label for a holding's profit percentage when its basis is zero",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "Заявката не върна данни",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "Няма налични резултати от заявка",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "Резултат от заявка",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_one": {
    message: "{count} ред",
    description:
      "Count of result rows beside the Holdings table title (one form)",
  },
  "page.holdings.rowCount_other": {
    message: "{count} реда",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "Неизвестен тип резултат",
    description: "Error message for unrecognized result type",
  },
};

export default bgHoldings;
