export interface TranslationEntry {
  message: string;
  description: string;
}

const ptAccountReport: Record<string, TranslationEntry> = {
  "page.accountReport.accountBalance": {
    message: "Saldo da conta",
    description: "Label for account balance section",
  },
  "page.accountReport.accountBalanceDescription": {
    message: "Monitore a progressão do saldo da conta ao longo do tempo",
    description: "Description for account balance chart",
  },
  "page.accountReport.accountJournal": {
    message: "Diário da conta",
    description: "Label for account journal section",
  },
  "page.accountReport.accountJournalDescription": {
    message: "Lançamentos do diário afetando a conta:",
    description: "Description prefix for account journal",
  },
  "page.accountReport.title": {
    message: "Relatório da conta",
    description: "Title for account report page",
  },
  "page.accountReport.changesOverTime": {
    message: "Mudanças ao longo do tempo",
    description: "Label for changes over time section",
  },
  "page.accountReport.changesOverTimeDescription": {
    message: "Visualize mudanças na conta ao longo do tempo",
    description: "Description for changes over time chart",
  },
  "page.accountReport.errorLoadingJournal": {
    message: "Erro ao carregar dados do diário",
    description: "Error message for account journal data",
  },
  "page.accountReport.loading": {
    message: "Carregando dados da conta...",
    description: "Loading message for account data",
  },
  "page.accountReport.notFound": {
    message:
      "Não existe nenhuma conta chamada {accountName} neste livro contábil.",
    description:
      "Missing-account message; {accountName} is the requested account name",
  },
  "page.accountReport.noData": {
    message: "Nenhum dado de conta encontrado para esta conta.",
    description: "Empty state message for account data",
  },
  "page.accountReport.noDataMatchFilters": {
    message: "Não foram encontrados dados da conta para os filtros atuais.",
    description: "Empty account report when ledger filters are active",
  },
  "page.accountReport.zeroChartTitle": {
    message: "Saldos e variações zerados",
    description:
      "Heading when an account chart has entries and zero aggregate values",
  },
  "page.accountReport.entriesOffsetWithinPeriod": {
    message:
      "Os lançamentos desta conta se compensam dentro dos períodos exibidos.",
    description:
      "Account chart message when entries net to zero within each plotted period",
  },
  "page.accountReport.tryShorterInterval": {
    message: "Escolha um intervalo menor para ver a movimentação.",
    description:
      "Account chart guidance for seeing activity within a plotted period",
  },
  "page.accountReport.entriesValuedAtZero": {
    message:
      "Esta conta contém lançamentos com valor zero na conversão selecionada.",
    description:
      "Account chart message when every entry-dated value is zero in the selected conversion",
  },
  "page.accountReport.tryConversion": {
    message: "Experimente {conversion} no seletor de conversão.",
    description:
      "Account chart guidance to try another valuation; {conversion} is the option label",
  },
  "page.accountReport.noJournalEntries": {
    message: "Nenhum lançamento no diário",
    description: "Heading when no journal entries exist",
  },
  "page.accountReport.noJournalEntriesForAccount": {
    message: "Nenhum lançamento no diário encontrado para esta conta.",
    description: "Message when no journal entries exist for account",
  },
  "page.accountReport.period": {
    message: "Período",
    description: "Column header for a chart period in the account period table",
  },
  "page.accountReport.periodAmount": {
    message: "Valor",
    description: "Column header for the amounts of a chart period",
  },
  "page.accountReport.periodData": {
    message: "Dados por período",
    description: "Disclosure label for the account chart's period data table",
  },
  "page.accountReport.periodThrough": {
    message: "{period}, até {date} inclusive",
    description:
      "Label when a chart period ends early. {period} is the chart's label, and {date} is the last day included in yyyy-MM-dd form.",
  },
};

export default ptAccountReport;
