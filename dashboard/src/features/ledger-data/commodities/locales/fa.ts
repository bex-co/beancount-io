export interface TranslationEntry {
  message: string;
  description: string;
}

const faCommodities: Record<string, TranslationEntry> = {
  "page.commodities.commodities": {
    message: "کالاها و ارزها",
    description: "Commodities/currencies view in ledger",
  },
  "page.commodities.failedToLoadCommodities": {
    message: "بارگذاری کالاها و ارزها ناموفق بود",
    description: "Error title when commodities fail to load",
  },
  "page.commodities.noCommoditiesFound": {
    message: "تاریخچه قیمتی یافت نشد",
    description:
      "Empty state title when the ledger records no commodity prices",
  },
  "page.commodities.noCommoditiesFoundDescription": {
    message:
      "در این دفتر هیچ قیمتی ثبت نشده است، بنابراین تاریخچه‌ای از نرخ تبدیل برای نمایش وجود ندارد.",
    description:
      "Empty state description when the ledger records no commodity prices",
  },
  "page.commodities.noPricesInPeriod": {
    message:
      "در این دفتر برای بازهٔ انتخاب\u200cشده هیچ قیمتی ثبت نشده است. برای دیدن کل تاریخچهٔ قیمت\u200cها، فیلتر زمان را پاک کنید.",
    description:
      "Empty state description when the Time filter selects a period with no commodity prices",
  },
  "page.commodities.priceHistoryDataPoints_one": {
    message: "تاریخچه قیمت با {count} نقطه داده",
    description:
      "Description showing number of price data points. {count} is replaced with the number of data points.",
  },
  "page.commodities.priceHistoryDataPoints_other": {
    message: "تاریخچه قیمت با {count} نقطه داده",
    description:
      "Description showing number of price data points. {count} is replaced with the number of data points.",
  },
  "page.commodities.showPriceHistory": {
    message: "نمایش تاریخچه قیمت {pair}",
    description: "دکمه آشکار کردن جدول قیمت‌های تاریخ‌دار",
  },
  "page.commodities.hidePriceHistory": {
    message: "پنهان کردن تاریخچه قیمت {pair}",
    description: "دکمه بستن جدول قیمت‌های تاریخ‌دار",
  },
  "page.commodities.priceHistoryDate": {
    message: "تاریخ",
    description: "عنوان ستون تاریخ‌ها",
  },
  "page.commodities.priceHistoryPrice": {
    message: "قیمت ({quote})",
    description: "عنوان ستون قیمت‌ها به ارز مظنه",
  },
  "page.commodities.managedSources": {
    message: "منابع قیمت مدیریت‌شده",
    description:
      "Title of the panel listing managed price feeds the ledger includes",
  },
  "page.commodities.managedSourcesDescription": {
    message:
      "قیمت‌هایی که این دفتر از یک منبع مدیریت‌شده دریافت می‌کند. هر چند دقیقه به‌روزرسانی می‌شوند؛ ورودی‌های قیمت خودتان اولویت دارند.",
    description: "Description of the managed price sources panel",
  },
  "page.commodities.freshness.recent": {
    message: "به‌روز",
    description:
      "Freshness badge: the managed feed's newest price is at most seven days old",
  },
  "page.commodities.freshness.stale": {
    message: "قدیمی",
    description:
      "Freshness badge: the managed feed's newest price is more than seven days old",
  },
  "page.commodities.freshness.unavailable": {
    message: "در دسترس نیست",
    description:
      "Freshness badge: no valid price has been received from the managed feed",
  },
  "page.commodities.latestPriceDate": {
    message: "آخرین قیمت {date}",
    description:
      "Date of the managed feed's newest price. {date} is a formatted date.",
  },
  "page.commodities.nextRefreshAt": {
    message: "به‌روزرسانی بعدی {time}",
    description:
      "When the feed will next be re-fetched. {time} is a formatted date and time.",
  },
  "page.commodities.neverObserved": {
    message: "هنوز قیمتی دریافت نشده است",
    description: "Shown when a managed feed has never delivered a valid price",
  },
  "page.commodities.lastError": {
    message: "آخرین خطا: {error}",
    description:
      "Why the last refresh of a managed feed failed. {error} is the technical cause.",
  },
  "page.commodities.refreshPrices": {
    message: "به‌روزرسانی قیمت‌ها",
    description: "Button that re-fetches the ledger's managed price feeds now",
  },
  "page.commodities.refreshingPrices": {
    message: "در حال به‌روزرسانی…",
    description: "Refresh button label while the refresh is in progress",
  },
  "page.commodities.refreshPricesFailed": {
    message: "به‌روزرسانی قیمت‌ها ممکن نشد",
    description: "Toast shown when refreshing managed prices fails",
  },
  "page.commodities.chartsReloadFailed": {
    message: "قیمت‌ها به‌روز شدند، اما بارگذاری دوبارهٔ نمودارها ممکن نشد.",
    description:
      "Shown on the managed price sources card when a refresh was acknowledged but reading the price charts again failed",
  },
  "page.commodities.reloadCharts": {
    message: "بارگذاری دوبارهٔ نمودارها",
    description:
      "Button that reads the price charts again after a failed reload, without refreshing the managed feeds",
  },
};

export default faCommodities;
