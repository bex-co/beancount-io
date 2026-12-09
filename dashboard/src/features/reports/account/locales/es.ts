export interface TranslationEntry {
  message: string;
  description: string;
}

const esAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "Saldo de la cuenta",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message:
      "Monitorear el progreso del saldo de la cuenta a lo largo del tiempo",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "Diario de la cuenta",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "Asientos del diario que afectan la cuenta:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "Informe de la cuenta",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "Cambios a lo largo del tiempo",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "Ver cambios en la cuenta a lo largo del tiempo",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "Error al cargar los datos del diario",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "Cargando datos de la cuenta...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message:
      "No hay ninguna cuenta llamada {accountName} en este libro contable.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "No se encontraron datos de cuenta para esta cuenta.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "No se encontraron datos de la cuenta con los filtros actuales.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "Saldos y cambios en cero",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "Los movimientos de esta cuenta se compensan dentro de los periodos mostrados.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "Elige un intervalo más corto para ver los movimientos.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message:
      "Esta cuenta tiene movimientos valorados en cero con la conversión elegida.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "Prueba {conversion} en el selector de conversión.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "Sin asientos del diario",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "No se encontraron asientos del diario para esta cuenta.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "Período",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "Importe",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "Datos por período",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}, hasta el {date}",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default esAccountReport;
