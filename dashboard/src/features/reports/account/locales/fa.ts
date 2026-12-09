export interface TranslationEntry {
  message: string;
  description: string;
}

const faAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "مانده حساب",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "نظارت بر روند مانده حساب در طول زمان",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "دفتر روزنامه حساب",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "ثبت‌های دفتر روزنامه مؤثر بر حساب:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "گزارش حساب",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "تغییرات در طول زمان",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "مشاهده تغییرات حساب در طول زمان",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "خطا در بارگذاری داده‌های دفتر روزنامه",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "در حال بارگذاری داده‌های حساب...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "در این دفتر کل حسابی با نام {accountName} وجود ندارد.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "هیچ داده حسابی برای این حساب یافت نشد.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "با فیلترهای فعلی هیچ داده‌ای برای این حساب یافت نشد.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "مانده‌ها و تغییرات صفر",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "ثبت‌های این حساب در دوره‌های نمایش‌داده‌شده یکدیگر را خنثی می‌کنند.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "برای دیدن گردش حساب، بازهٔ کوتاه‌تری انتخاب کنید.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message: "این حساب ثبت‌هایی دارد که با تبدیل انتخاب‌شده ارزششان صفر است.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "در گزینه‌های تبدیل، «{conversion}» را انتخاب کنید.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "ثبت دفتر روزنامه‌ای وجود ندارد",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "هیچ ثبت دفتر روزنامه‌ای برای این حساب یافت نشد.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "دوره",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "مبلغ",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "داده‌های دوره‌ای",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}، تا پایان {date}",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default faAccountReport;
