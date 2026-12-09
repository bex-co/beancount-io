export interface TranslationEntry {
  message: string;
  description: string;
}

const enAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.title": {
    message: "Account Report",
    description: "Title for account report page",
  },
  "page.accountReport.accountBalance": {
    message: "Account Balance",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "Monitor account balance progression over time",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "Account Journal",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "Journal entries affecting account:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.changesOverTime": {
    message: "Changes Over Time",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "View account changes over time",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "Error loading journal data",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "Loading account data...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "No account named {accountName} in this ledger.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "No account data found for this account.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "No account data found for the current filters.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "Zero balances and changes",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "This account’s entries offset each other within the periods shown.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "Choose a shorter interval to see the activity.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message:
      "This account has entries valued at zero in the selected conversion.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "Try {conversion} in the conversion control.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "No Journal Entries",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "No journal entries found for this account.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "Period",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "Amount",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "Period data",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}, through {date}",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default enAccountReport;
