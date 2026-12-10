export interface TranslationEntry {
  message: string;
  description: string;
}

const ptCashFlow: Record<string, TranslationEntry> = {
  "page.cashFlow.accountClosed": {
    message: "Fechada",
    description: "Status label for a closed cash account",
  },
  "page.cashFlow.accountColumn": {
    message: "Conta",
    description: "Column header for the cash account name",
  },
  "page.cashFlow.accountOpen": {
    message: "Aberta",
    description: "Status label for an open cash account",
  },
  "page.cashFlow.balanceColumn": {
    message: "Saldo",
    description: "Column header for the cash account balance",
  },
  "page.cashFlow.byActivity": {
    message: "Por atividade",
    description: "Tab label for the per-activity cash flow chart",
  },
  "page.cashFlow.byActivityDescription": {
    message:
      "Fluxos de caixa operacionais, de investimento e de financiamento de {ledgerName} por intervalo",
    description: "Description for the per-activity cash flow chart",
  },
  "page.cashFlow.cashAccountsDescription": {
    message:
      "Contas tratadas como caixa e equivalentes ao elaborar esta demonstração.",
    description: "Description for the cash and equivalents status panel",
  },
  "page.cashFlow.cashAccountsTitle": {
    message: "Caixa e equivalentes neste relatório",
    description: "Title for the cash and equivalents status panel",
  },
  "page.cashFlow.classificationDocLink": {
    message: "Como as contas são classificadas",
    description:
      "Link text in the cash flow page header that opens the documentation on classifying accounts with cash-flow-role",
  },
  "page.cashFlow.closingCash": {
    message: "Caixa e equivalentes no fim do período",
    description: "Label for the closing cash and cash equivalents balance",
  },
  "page.cashFlow.declaredRoleBadge": {
    message: "declarado",
    description:
      "Marker shown next to cash-flow rows whose activity classification is declared in the ledger",
  },
  "page.cashFlow.declaredRoleTooltip": {
    message: "Atividade declarada no razão via metadados cash-flow-role",
    description:
      "Tooltip for the declared marker explaining the classification comes from cash-flow-role metadata in the ledger",
  },
  "page.cashFlow.financing": {
    message: "Atividades de financiamento",
    description: "Section title for financing cash flows",
  },
  "page.cashFlow.hideClosedAccounts": {
    message: "Ocultar fechadas",
    description: "Button label to hide closed cash accounts",
  },
  "page.cashFlow.investing": {
    message: "Atividades de investimento",
    description: "Section title for investing cash flows",
  },
  "page.cashFlow.netCashFlow": {
    message: "Fluxo de caixa líquido",
    description: "Tab label for the net cash flow chart",
  },
  "page.cashFlow.netCashFlowDescription": {
    message:
      "Acompanhe o fluxo de caixa líquido de {ledgerName} por moeda ao longo do tempo",
    description: "Description for the net cash flow chart",
  },
  "page.cashFlow.netChangeInCash": {
    message: "Variação líquida de caixa e equivalentes",
    description: "Label for the net change in cash and cash equivalents",
  },
  "page.cashFlow.netChangeDescription": {
    message:
      "Caixa e equivalentes no início e no fim do período de {ledgerName} com a variação líquida do período",
    description: "Description for the net change in cash summary card",
  },
  "page.cashFlow.netChangeWithRoundingDescription": {
    message:
      "Caixa e equivalentes no início e no fim do período de {ledgerName} com a variação líquida do período. A diferença de arredondamento é o arredondamento do custo que o Beancount aceita dentro da tolerância de cada transação: faz parte da variação líquida, mas de nenhuma atividade.",
    description:
      "Description for the net change in cash summary card when it shows a rounding residual line: the cost rounding Beancount accepts in each transaction, which moved no cash and belongs to no operating, investing or financing activity",
  },
  "page.cashFlow.noCashAccounts": {
    message:
      "Nenhuma conta de {assets} tem um nome como {names}, e nenhuma declara {role} em sua diretiva de abertura. Adicione {role} sob a diretiva de abertura de cada conta bancária ou carteira.",
    description:
      'Cash flow empty state when the ledger has accounts but none counts as cash; {assets} is the ledger\'s own assets root name, {names} the account names the cash rule looks for (kept as written), and {role} the literal cash-flow-role: "cash" metadata line',
  },
  "page.cashFlow.noCashAccountsTitle": {
    message: "Nenhuma conta é considerada caixa",
    description:
      "Cash flow empty state title when no account in the ledger counts as cash",
  },
  "page.cashFlow.noData": {
    message: "Nenhum dado de fluxo de caixa encontrado para este livro-razão.",
    description: "Empty state message for cash flow statement",
  },
  "page.cashFlow.noDataMatchFilters": {
    message:
      "Não foram encontrados dados de fluxo de caixa para os filtros atuais.",
    description: "Empty cash flow statement when ledger filters are active",
  },
  "page.cashFlow.openingCash": {
    message: "Caixa e equivalentes no início do período",
    description: "Label for the opening cash and cash equivalents balance",
  },
  "page.cashFlow.operating": {
    message: "Atividades operacionais",
    description: "Section title for operating cash flows",
  },
  "page.cashFlow.pricedExchangeDescription": {
    message:
      "O fluxo de caixa lê cada valor ao custo, mas em {exchanges} o caixa foi trocado por outra moeda a um preço, então as atividades não explicam a variação do caixa. Escolha outro período ou consulte o balanço patrimonial. A exportação fica indisponível até a demonstração conferir.",
    description:
      "Refusal when the period holds an exchange of cash between currencies at a price; {exchanges} lists each such transaction as its ISO date and its narration in parentheses",
  },
  "page.cashFlow.reconciliationDescription": {
    message:
      "A conversão ou os filtros selecionados não correspondem aos movimentos de caixa registrados. Tente {atCost} ou ajuste os filtros do relatório. A exportação fica indisponível até que o relatório seja reconciliado.",
    description:
      "Recovery guidance when conversion or filtering prevents cash-flow reconciliation",
  },
  "page.cashFlow.reconciliationDescriptionAtCost": {
    message:
      "Os movimentos registrados neste período não conferem com as contas de caixa ao custo. Ajuste os filtros do relatório ou verifique se o livro tem erros. A exportação fica indisponível até a demonstração conferir.",
    description:
      "Recovery guidance when cash flow does not reconcile while At Cost is already selected",
  },
  "page.cashFlow.reconciliationTitle": {
    message: "Não é possível reconciliar o fluxo de caixa",
    description: "Title for the unsupported cash-flow reconciliation state",
  },
  "page.cashFlow.showClosedAccounts": {
    message: "Mostrar fechadas",
    description: "Button label to reveal closed cash accounts",
  },
  "page.cashFlow.statusColumn": {
    message: "Status",
    description: "Column header for the cash account open/closed status",
  },
  "page.cashFlow.unknownCashFlowRole": {
    message: "Valor de cash-flow-role desconhecido, usando o padrão",
    description:
      "Note shown when an account's cash-flow-role metadata value is not a valid role and the default heuristic is used",
  },
};

export default ptCashFlow;
