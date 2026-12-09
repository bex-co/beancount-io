export interface TranslationEntry {
  message: string;
  description: string;
}

const deAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "Kontosaldo",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "Überwachen Sie die Entwicklung des Kontosaldos im Zeitverlauf",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "Kontojournal",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "Journaleinträge, die das Konto betreffen:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "Kontobericht",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "Änderungen im Zeitverlauf",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "Kontoänderungen im Zeitverlauf anzeigen",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "Fehler beim Laden der Journaldaten",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "Kontodaten werden geladen...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "In diesem Hauptbuch gibt es kein Konto namens {accountName}.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "Keine Kontodaten für dieses Konto gefunden.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "Für die aktuellen Filter wurden keine Kontodaten gefunden.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "Salden und Veränderungen von null",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "Die Buchungen dieses Kontos gleichen sich innerhalb der angezeigten Zeiträume aus.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "Wählen Sie ein kürzeres Intervall, um den Verlauf zu sehen.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message:
      "Die Buchungen dieses Kontos haben bei der gewählten Umrechnung den Wert null.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "Wählen Sie im Umrechnungsmenü „{conversion}“.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "Keine Journaleinträge",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "Keine Journaleinträge für dieses Konto gefunden.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "Zeitraum",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "Betrag",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "Daten je Zeitraum",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}, bis einschließlich {date}",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default deAccountReport;
