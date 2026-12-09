export interface TranslationEntry {
  message: string;
  description: string;
}

const zhAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "账户余额",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "监控账户余额随时间的变化",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "账户日记账",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "影响账户的日记账条目：",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "账户报告",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "随时间的变化",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "查看账户随时间的变化",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "加载日记账数据时出错",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "加载账户数据中...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "此账本中没有名为 {accountName} 的账户。",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "未找到此账户的数据。",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "当前筛选条件下未找到此账户的数据。",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "余额和变动均为零",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message: "此账户的分录在各显示期间内相互抵消。",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "选择更短的间隔即可查看变动。",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message: "使用所选换算方式时，此账户的分录估值为零。",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "在换算选项中试试“{conversion}”。",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "无日记账条目",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "未找到此账户的日记账条目。",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "期间",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "金额",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "各期间数据",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}（截至 {date}）",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default zhAccountReport;
