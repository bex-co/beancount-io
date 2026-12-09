export interface TranslationEntry {
  message: string;
  description: string;
}

const jaAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "口座残高",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "時系列での口座残高の推移を監視",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "口座仕訳帳",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "口座に影響する仕訳エントリ:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "口座レポート",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "時系列の変化",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "時系列での口座の変化を表示",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "仕訳データの読み込みエラー",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "口座データを読み込み中...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "この元帳に {accountName} という名前の勘定科目はありません。",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "この口座の口座データが見つかりません。",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "現在の絞り込み条件に一致する口座データがありません。",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "残高と増減がゼロ",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message: "表示期間ごとに、この勘定の取引が相殺されています。",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "取引の動きを見るには、より短い間隔を選択してください。",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message: "選択した換算方法では、この勘定の取引の評価額はゼロです。",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "換算の選択欄で「{conversion}」を試してください。",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "仕訳エントリがありません",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "この口座の仕訳エントリが見つかりません。",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "期間",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "金額",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "期間別データ",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}（{date}まで）",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default jaAccountReport;
