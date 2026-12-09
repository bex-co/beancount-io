export interface TranslationEntry {
  message: string;
  description: string;
}

const ruAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "Баланс счёта",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "Отслеживание изменения баланса счёта со временем",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "Журнал счёта",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "Записи журнала, влияющие на счёт:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "Отчёт по счёту",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "Изменения со временем",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "Просмотр изменений счёта со временем",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "Ошибка загрузки данных журнала",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "Загрузка данных счёта...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "В этой книге нет счёта с именем {accountName}.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "Данные счёта не найдены для этого счёта.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "По текущим фильтрам не найдено данных по счёту.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "Нулевые остатки и изменения",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "Проводки по этому счёту взаимно погашаются в пределах отображаемых периодов.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message:
      "Выберите более короткий интервал, чтобы увидеть движение по счёту.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message:
      "В этом счёте есть проводки с нулевой стоимостью при выбранном пересчёте.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "Попробуйте вариант «{conversion}» в настройке пересчёта.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "Нет записей журнала",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "Записи журнала не найдены для этого счёта.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "Период",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "Сумма",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "Данные по периодам",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}, по {date} включительно",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default ruAccountReport;
