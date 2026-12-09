export interface TranslationEntry {
  message: string;
  description: string;
}

const jaHoldings: Record<string, TranslationEntry> = {
  "page.holdings.column.acquisitionDate": {
    message: "取得日",
    description:
      "Holdings table column header: the date the lot was acquired (its cost date)",
  },
  "page.holdings.column.averageCost": {
    message: "平均取得単価",
    description:
      "Holdings by Currency table column header: book value divided by units, per unit",
  },
  "page.holdings.column.bookValue": {
    message: "簿価",
    description:
      "Holdings table column header: what the units cost in total (cost basis)",
  },
  "page.holdings.column.cost": {
    message: "取得単価",
    description: "Holdings table column header: the lot's cost per unit",
  },
  "page.holdings.column.marketValue": {
    message: "時価",
    description:
      "Holdings table column header: the units valued at the latest price",
  },
  "page.holdings.column.price": {
    message: "価格",
    description:
      "Holdings table column header: the latest price per unit, from the ledger's price directives",
  },
  "page.holdings.column.units": {
    message: "数量",
    description:
      "Holdings table column header: the quantity held, with its commodity",
  },
  "page.holdings.column.unrealizedProfitPct": {
    message: "含み損益 (%)",
    description:
      "Holdings table column header: gain or loss of market value over book value, in percent",
  },
  "page.holdings.exportCsv": {
    message: "CSVエクスポート",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "保有資産",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "口座別保有資産",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "コスト通貨別保有資産",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "通貨別保有資産",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message:
      "{pairs} の価格がないため、これらの保有資産は取得原価で評価されています。",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.percentageNotApplicable": {
    message: "該当なし",
    description:
      "Accessible label for a holding's profit percentage when its basis is zero",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "クエリからデータが返されませんでした",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "クエリ結果がありません",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "クエリ結果",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_other": {
    message: "{count} 行",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "不明な結果タイプ",
    description: "Error message for unrecognized result type",
  },
};

export default jaHoldings;
