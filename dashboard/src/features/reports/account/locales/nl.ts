export interface TranslationEntry {
  message: string;
  description: string;
}

const nlAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "Rekeningsaldo",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "Volg de balans van rekeningen over tijd",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "Rekeningjournaal",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "Journaalposten die rekening beïnvloeden:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "Rekeningrapport",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "Wijzigingen over tijd",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "Bekijk rekeningwijzigingen over tijd",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "Fout bij laden journaalgegevens",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "Rekeninggegevens laden...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "Dit grootboek bevat geen rekening met de naam {accountName}.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "Geen rekeninggegevens gevonden voor deze rekening.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "Geen rekeninggegevens gevonden voor de huidige filters.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "Saldi en wijzigingen staan op nul",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "De boekingen van deze rekening vallen binnen de getoonde perioden tegen elkaar weg.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "Kies een korter interval om de activiteit te zien.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message:
      "Deze rekening heeft boekingen met een waarde van nul bij de gekozen omrekening.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "Probeer {conversion} in het omrekenmenu.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "Geen journaalposten",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "Geen journaalposten gevonden voor deze rekening.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "Periode",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "Bedrag",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "Gegevens per periode",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}, tot en met {date}",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default nlAccountReport;
