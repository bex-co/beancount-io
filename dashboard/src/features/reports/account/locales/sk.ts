export interface TranslationEntry {
  message: string;
  description: string;
}

const skAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "Zostatok účtu",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "Sledujte vývoj zostatku účtu v čase",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "Denník účtu",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "Záznamy v denníku ovplyvňujúce účet:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "Prehľad účtu",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "Zmeny v čase",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "Zobraziť zmeny na účte v čase",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "Chyba pri načítaní dát denníka",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "Načítavam údaje účtu...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "V tejto účtovnej knihe nie je účet s názvom {accountName}.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "Pre tento účet sa nenašli žiadne údaje.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "Aktuálnym filtrom nezodpovedajú žiadne údaje o účte.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "Nulové zostatky a zmeny",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "Zápisy na tomto účte sa v zobrazených obdobiach navzájom vyrovnávajú.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "Ak chcete vidieť pohyby, vyberte kratší interval.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message:
      "Tento účet má zápisy, ktoré majú pri zvolenom prepočte nulovú hodnotu.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "V nastavení prepočtu vyskúšajte možnosť {conversion}.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "Žiadne záznamy v denníku",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "Pre tento účet sa nenašli žiadne záznamy v denníku.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "Obdobie",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "Suma",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "Údaje podľa období",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}, do {date} vrátane",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default skAccountReport;
