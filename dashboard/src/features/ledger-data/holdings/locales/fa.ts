export interface TranslationEntry {
  message: string;
  description: string;
}

const faHoldings: Record<string, TranslationEntry> = {
  "page.holdings.column.acquisitionDate": {
    message: "تاریخ خرید",
    description:
      "Holdings table column header: the date the lot was acquired (its cost date)",
  },
  "page.holdings.column.averageCost": {
    message: "میانگین بهای تمام‌شده",
    description:
      "Holdings by Currency table column header: book value divided by units, per unit",
  },
  "page.holdings.column.bookValue": {
    message: "ارزش دفتری",
    description:
      "Holdings table column header: what the units cost in total (cost basis)",
  },
  "page.holdings.column.cost": {
    message: "بهای تمام‌شده",
    description: "Holdings table column header: the lot's cost per unit",
  },
  "page.holdings.column.marketValue": {
    message: "ارزش بازار",
    description:
      "Holdings table column header: the units valued at the latest price",
  },
  "page.holdings.column.price": {
    message: "قیمت",
    description:
      "Holdings table column header: the latest price per unit, from the ledger's price directives",
  },
  "page.holdings.column.units": {
    message: "واحدها",
    description:
      "Holdings table column header: the quantity held, with its commodity",
  },
  "page.holdings.column.unrealizedProfitPct": {
    message: "سود تحقق‌نیافته (٪)",
    description:
      "Holdings table column header: gain or loss of market value over book value, in percent",
  },
  "page.holdings.exportCsv": {
    message: "خروجی CSV",
    description: "Button text to export data as CSV",
  },
  "page.holdings.holdings": {
    message: "دارایی‌های نگهداری شده",
    description: "Holdings/investments view in ledger",
  },
  "page.holdings.holdingsByAccount": {
    message: "دارایی‌ها بر اساس حساب",
    description: "Tab label for holdings grouped by account",
  },
  "page.holdings.holdingsByCostCurrency": {
    message: "دارایی‌ها بر اساس ارز بهای تمام شده",
    description: "Tab label for holdings grouped by cost currency",
  },
  "page.holdings.holdingsByCurrency": {
    message: "دارایی‌ها بر اساس ارز",
    description: "Tab label for holdings grouped by currency",
  },
  "page.holdings.missingPrices": {
    message:
      "برای {pairs} قیمتی ثبت نشده است، بنابراین این دارایی‌ها به بهای تمام‌شده ارزش‌گذاری می‌شوند.",
    description:
      "Note above the Holdings table naming the commodity→cost currency pairs the ledger has no price directive for; those lots are valued at cost",
  },
  "page.holdings.percentageNotApplicable": {
    message: "قابل اعمال نیست",
    description:
      "Accessible label for a holding's profit percentage when its basis is zero",
  },
  "page.holdings.noDataReturnedFromQuery": {
    message: "پرس‌وجو هیچ داده‌ای برنگرداند",
    description: "Message when query returns empty result",
  },
  "page.holdings.noQueryResultsAvailable": {
    message: "نتیجه پرس‌وجویی موجود نیست",
    description: "Message when no query results exist",
  },
  "page.holdings.queryResult": {
    message: "نتیجه پرس‌وجو",
    description: "Section title for query result",
  },
  "page.holdings.rowCount_one": {
    message: "{count} ردیف",
    description:
      "Count of result rows beside the Holdings table title (one form)",
  },
  "page.holdings.rowCount_other": {
    message: "{count} ردیف",
    description:
      "Count of result rows beside the Holdings table title (other form)",
  },
  "page.holdings.unknownResultType": {
    message: "نوع نتیجه نامشخص",
    description: "Error message for unrecognized result type",
  },
};

export default faHoldings;
