export interface TranslationEntry {
  message: string;
  description: string;
}

const bgAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "Баланс на сметката",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "Проследяване на прогресията на баланса на сметката във времето",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "Журнал на сметката",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "Записи в журнала, засягащи сметка:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "Отчет на сметката",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "Промени във времето",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "Преглед на промените в сметката във времето",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "Грешка при зареждане на данните от журнала",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "Зареждане на данните за сметката...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "В тази счетоводна книга няма сметка с име {accountName}.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "Няма намерени данни за тази сметка.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "Няма данни за сметката при текущите филтри.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "Нулеви салда и промени",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "Записите по тази сметка се компенсират взаимно в рамките на показаните периоди.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "Изберете по-кратък интервал, за да видите движенията.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message:
      "При избраното преобразуване записите по тази сметка са с нулева стойност.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "Пробвайте „{conversion}“ в менюто за преобразуване.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "Няма записи в журнала",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "Няма намерени записи в журнала за тази сметка.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "Период",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "Сума",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "Данни по периоди",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}, до {date} включително",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default bgAccountReport;
