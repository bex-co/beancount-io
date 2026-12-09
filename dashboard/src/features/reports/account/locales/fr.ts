export interface TranslationEntry {
  message: string;
  description: string;
}

const frAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "Solde du compte",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "Surveiller l'évolution du solde du compte dans le temps",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "Journal du compte",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "Écritures de journal affectant le compte :",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "Rapport du compte",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "Évolutions dans le temps",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "Voir les variations du compte dans le temps",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "Erreur lors du chargement des données du journal",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "Chargement des données du compte...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message: "Aucun compte nommé {accountName} dans ce grand livre.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "Aucune donnée de compte trouvée pour ce compte.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "Aucune donnée du compte ne correspond aux filtres actuels.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "Soldes et variations à zéro",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "Les écritures de ce compte se compensent au sein des périodes affichées.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "Choisissez un intervalle plus court pour voir les mouvements.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message:
      "Ce compte contient des écritures dont la valeur est nulle avec la conversion sélectionnée.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "Essayez « {conversion} » dans le sélecteur de conversion.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "Aucune écriture de journal",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "Aucune écriture de journal trouvée pour ce compte.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "Période",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "Montant",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "Données par période",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}, jusqu’au {date} inclus",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default frAccountReport;
