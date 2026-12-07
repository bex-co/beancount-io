export interface TranslationEntry {
  message: string;
  description: string;
}

const koHoldings: Record<string, TranslationEntry> = {
  "page.holdings.exportCsv": {
    message: "CSV 내보내기",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "보유 자산",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "계정별 보유 자산",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "비용 통화별 보유 자산",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "통화별 보유 자산",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message: "{pairs}의 가격이 없어 해당 보유 자산은 취득 원가로 평가됩니다.",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "쿼리에서 반환된 데이터가 없습니다",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "쿼리 결과가 없습니다",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "쿼리 결과",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_other": {
    message: "{count}행",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "알 수 없는 결과 유형",
    description: "Error message for unrecognized result type",
  },
};

export default koHoldings;
