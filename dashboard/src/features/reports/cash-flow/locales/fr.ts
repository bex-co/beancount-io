export interface TranslationEntry {
  message: string;
  description: string;
}

const frCashFlow: Record<string, TranslationEntry> = {
  "page.cashFlow.accountClosed": {
    message: "Fermé",
    description: "Status label for a closed cash account",
  },
  "page.cashFlow.accountColumn": {
    message: "Compte",
    description: "Column header for the cash account name",
  },
  "page.cashFlow.accountOpen": {
    message: "Ouvert",
    description: "Status label for an open cash account",
  },
  "page.cashFlow.balanceColumn": {
    message: "Solde",
    description: "Column header for the cash account balance",
  },
  "page.cashFlow.byActivity": {
    message: "Par activité",
    description: "Tab label for the per-activity cash flow chart",
  },
  "page.cashFlow.byActivityDescription": {
    message:
      "Flux de trésorerie opérationnels, d'investissement et de financement de {ledgerName} par intervalle",
    description: "Description for the per-activity cash flow chart",
  },
  "page.cashFlow.cashAccountsDescription": {
    message:
      "Comptes traités comme trésorerie et équivalents lors de l'établissement de cet état.",
    description: "Description for the cash and equivalents status panel",
  },
  "page.cashFlow.cashAccountsTitle": {
    message: "Trésorerie et équivalents dans ce rapport",
    description: "Title for the cash and equivalents status panel",
  },
  "page.cashFlow.classificationDocLink": {
    message: "Comment les comptes sont classés",
    description:
      "Link text in the cash flow page header that opens the documentation on classifying accounts with cash-flow-role",
  },
  "page.cashFlow.closingCash": {
    message: "Trésorerie et équivalents en fin de période",
    description: "Label for the closing cash and cash equivalents balance",
  },
  "page.cashFlow.declaredRoleBadge": {
    message: "déclaré",
    description:
      "Marker shown next to cash-flow rows whose activity classification is declared in the ledger",
  },
  "page.cashFlow.declaredRoleTooltip": {
    message:
      "Activité déclarée dans le grand livre via les métadonnées cash-flow-role",
    description:
      "Tooltip for the declared marker explaining the classification comes from cash-flow-role metadata in the ledger",
  },
  "page.cashFlow.financing": {
    message: "Activités de financement",
    description: "Section title for financing cash flows",
  },
  "page.cashFlow.hideClosedAccounts": {
    message: "Masquer les comptes fermés",
    description: "Button label to hide closed cash accounts",
  },
  "page.cashFlow.investing": {
    message: "Activités d'investissement",
    description: "Section title for investing cash flows",
  },
  "page.cashFlow.netCashFlow": {
    message: "Flux de trésorerie net",
    description: "Tab label for the net cash flow chart",
  },
  "page.cashFlow.netCashFlowDescription": {
    message:
      "Suivez le flux de trésorerie net de {ledgerName} par devise au fil du temps",
    description: "Description for the net cash flow chart",
  },
  "page.cashFlow.netChangeInCash": {
    message: "Variation nette de la trésorerie et équivalents",
    description: "Label for the net change in cash and cash equivalents",
  },
  "page.cashFlow.netChangeDescription": {
    message:
      "Trésorerie et équivalents en début et en fin de période pour {ledgerName}, avec la variation nette sur la période",
    description: "Description for the net change in cash summary card",
  },
  "page.cashFlow.netChangeWithRoundingDescription": {
    message:
      "Trésorerie et équivalents en début et en fin de période pour {ledgerName}, avec la variation nette sur la période. L'écart d'arrondi est l'arrondi du coût que Beancount accepte dans la tolérance de chaque transaction : il fait partie de la variation nette, mais d'aucune activité.",
    description:
      "Description for the net change in cash summary card when it shows a rounding residual line: the cost rounding Beancount accepts in each transaction, which moved no cash and belongs to no operating, investing or financing activity",
  },
  "page.cashFlow.noCashAccounts": {
    message:
      "Aucun compte de {assets} ne porte un nom comme {names}, et aucun ne déclare {role} dans sa directive d'ouverture. Ajoutez {role} sous la directive d'ouverture de chaque compte bancaire ou portefeuille.",
    description:
      'Cash flow empty state when the ledger has accounts but none counts as cash; {assets} is the ledger\'s own assets root name, {names} the account names the cash rule looks for (kept as written), and {role} the literal cash-flow-role: "cash" metadata line',
  },
  "page.cashFlow.noCashAccountsTitle": {
    message: "Aucun compte n'est traité comme trésorerie",
    description:
      "Cash flow empty state title when no account in the ledger counts as cash",
  },
  "page.cashFlow.noData": {
    message: "Aucune donnée de flux de trésorerie trouvée pour ce grand livre.",
    description: "Empty state message for cash flow statement",
  },
  "page.cashFlow.noDataMatchFilters": {
    message:
      "Aucune donnée de flux de trésorerie ne correspond aux filtres actuels.",
    description: "Empty cash flow statement when ledger filters are active",
  },
  "page.cashFlow.openingCash": {
    message: "Trésorerie et équivalents en début de période",
    description: "Label for the opening cash and cash equivalents balance",
  },
  "page.cashFlow.operating": {
    message: "Activités opérationnelles",
    description: "Section title for operating cash flows",
  },
  "page.cashFlow.pricedExchangeDescription": {
    message:
      "Le flux de trésorerie lit chaque montant au coût, mais dans {exchanges}, de la trésorerie a été changée contre une autre devise à un cours, donc les activités ne peuvent pas expliquer la variation de trésorerie. Choisissez une autre période ou consultez le bilan. L'export reste indisponible tant que l'état ne concorde pas.",
    description:
      "Refusal when the period holds an exchange of cash between currencies at a price; {exchanges} lists each such transaction as its ISO date and its narration in parentheses",
  },
  "page.cashFlow.reconciliationDescription": {
    message:
      "La conversion ou les filtres sélectionnés ne correspondent pas aux mouvements de trésorerie enregistrés. Essayez {atCost} ou ajustez les filtres du rapport. L'exportation reste indisponible tant que le rapport ne concorde pas.",
    description:
      "Recovery guidance when conversion or filtering prevents cash-flow reconciliation",
  },
  "page.cashFlow.reconciliationDescriptionAtCost": {
    message:
      "Les mouvements enregistrés sur cette période ne concordent pas avec les comptes de trésorerie au coût. Ajustez les filtres du rapport ou vérifiez les erreurs du registre. L'export reste indisponible tant que l'état ne concorde pas.",
    description:
      "Recovery guidance when cash flow does not reconcile while At Cost is already selected",
  },
  "page.cashFlow.reconciliationTitle": {
    message: "Le flux de trésorerie ne peut pas être rapproché",
    description: "Title for the unsupported cash-flow reconciliation state",
  },
  "page.cashFlow.showClosedAccounts": {
    message: "Afficher les comptes fermés",
    description: "Button label to reveal closed cash accounts",
  },
  "page.cashFlow.statusColumn": {
    message: "Statut",
    description: "Column header for the cash account open/closed status",
  },
  "page.cashFlow.unknownCashFlowRole": {
    message:
      "Valeur cash-flow-role inconnue, la valeur par défaut est utilisée",
    description:
      "Note shown when an account's cash-flow-role metadata value is not a valid role and the default heuristic is used",
  },
};

export default frCashFlow;
