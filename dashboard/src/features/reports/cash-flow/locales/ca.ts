export interface TranslationEntry {
  message: string;
  description: string;
}

const caCashFlow: Record<string, TranslationEntry> = {
  "page.cashFlow.accountClosed": {
    message: "Tancada",
    description: "Status label for a closed cash account",
  },
  "page.cashFlow.accountColumn": {
    message: "Compte",
    description: "Column header for the cash account name",
  },
  "page.cashFlow.accountOpen": {
    message: "Oberta",
    description: "Status label for an open cash account",
  },
  "page.cashFlow.balanceColumn": {
    message: "Balanç",
    description: "Column header for the cash account balance",
  },
  "page.cashFlow.byActivity": {
    message: "Per activitat",
    description: "Tab label for the per-activity cash flow chart",
  },
  "page.cashFlow.byActivityDescription": {
    message:
      "Fluxos de caixa operatius, d'inversió i de finançament de {ledgerName} per interval",
    description: "Description for the per-activity cash flow chart",
  },
  "page.cashFlow.cashAccountsDescription": {
    message:
      "Comptes tractats com a efectiu i equivalents en elaborar aquest estat.",
    description: "Description for the cash and equivalents status panel",
  },
  "page.cashFlow.cashAccountsTitle": {
    message: "Efectiu i equivalents en aquest informe",
    description: "Title for the cash and equivalents status panel",
  },
  "page.cashFlow.classificationDocLink": {
    message: "Com es classifiquen els comptes",
    description:
      "Link text in the cash flow page header that opens the documentation on classifying accounts with cash-flow-role",
  },
  "page.cashFlow.closingCash": {
    message: "Efectiu i equivalents al final del període",
    description: "Label for the closing cash and cash equivalents balance",
  },
  "page.cashFlow.declaredRoleBadge": {
    message: "declarat",
    description:
      "Marker shown next to cash-flow rows whose activity classification is declared in the ledger",
  },
  "page.cashFlow.declaredRoleTooltip": {
    message:
      "Activitat declarada al llibre major mitjançant metadades cash-flow-role",
    description:
      "Tooltip for the declared marker explaining the classification comes from cash-flow-role metadata in the ledger",
  },
  "page.cashFlow.financing": {
    message: "Activitats de finançament",
    description: "Section title for financing cash flows",
  },
  "page.cashFlow.hideClosedAccounts": {
    message: "Amaga les tancades",
    description: "Button label to hide closed cash accounts",
  },
  "page.cashFlow.investing": {
    message: "Activitats d'inversió",
    description: "Section title for investing cash flows",
  },
  "page.cashFlow.netCashFlow": {
    message: "Flux de caixa net",
    description: "Tab label for the net cash flow chart",
  },
  "page.cashFlow.netCashFlowDescription": {
    message:
      "Seguiu el flux de caixa net de {ledgerName} per moneda al llarg del temps",
    description: "Description for the net cash flow chart",
  },
  "page.cashFlow.netChangeInCash": {
    message: "Variació neta de l'efectiu i equivalents",
    description: "Label for the net change in cash and cash equivalents",
  },
  "page.cashFlow.netChangeDescription": {
    message:
      "Efectiu i equivalents a l'inici i al final del període de {ledgerName} amb la variació neta del període",
    description: "Description for the net change in cash summary card",
  },
  "page.cashFlow.netChangeWithRoundingDescription": {
    message:
      "Efectiu i equivalents a l'inici i al final del període de {ledgerName} amb la variació neta del període. La diferència d'arrodoniment és l'arrodoniment del cost que Beancount accepta dins la tolerància de cada transacció: forma part de la variació neta, però no de cap activitat.",
    description:
      "Description for the net change in cash summary card when it shows a rounding residual line: the cost rounding Beancount accepts in each transaction, which moved no cash and belongs to no operating, investing or financing activity",
  },
  "page.cashFlow.noCashAccounts": {
    message:
      "Cap compte de {assets} no té un nom com {names}, i cap no declara {role} a la seva directiva d'obertura. Afegiu {role} sota la directiva d'obertura de cada compte bancari o moneder.",
    description:
      'Cash flow empty state when the ledger has accounts but none counts as cash; {assets} is the ledger\'s own assets root name, {names} the account names the cash rule looks for (kept as written), and {role} the literal cash-flow-role: "cash" metadata line',
  },
  "page.cashFlow.noCashAccountsTitle": {
    message: "Cap compte no compta com a efectiu",
    description:
      "Cash flow empty state title when no account in the ledger counts as cash",
  },
  "page.cashFlow.noData": {
    message: "No s'han trobat dades de flux de caixa per a aquest llibre.",
    description: "Empty state message for cash flow statement",
  },
  "page.cashFlow.noDataMatchFilters": {
    message: "No s'han trobat dades de flux de caixa amb els filtres actuals.",
    description: "Empty cash flow statement when ledger filters are active",
  },
  "page.cashFlow.openingCash": {
    message: "Efectiu i equivalents a l'inici del període",
    description: "Label for the opening cash and cash equivalents balance",
  },
  "page.cashFlow.operating": {
    message: "Activitats operatives",
    description: "Section title for operating cash flows",
  },
  "page.cashFlow.pricedExchangeDescription": {
    message:
      "El flux de caixa llegeix cada import al cost, però a {exchanges} es va canviar efectiu per una altra moneda a un preu, de manera que les activitats no poden explicar el canvi en l'efectiu. Trieu un altre període o consulteu el balanç. L'exportació no està disponible fins que l'estat quadri.",
    description:
      "Refusal when the period holds an exchange of cash between currencies at a price; {exchanges} lists each such transaction as its ISO date and its narration in parentheses",
  },
  "page.cashFlow.reconciliationDescription": {
    message:
      "La conversió o els filtres seleccionats no quadren amb els moviments de caixa registrats. Proveu {atCost} o ajusteu els filtres de l'informe. L'exportació no està disponible fins que l'informe quadri.",
    description:
      "Recovery guidance when conversion or filtering prevents cash-flow reconciliation",
  },
  "page.cashFlow.reconciliationDescriptionAtCost": {
    message:
      "Els moviments registrats d'aquest període no quadren amb els comptes d'efectiu al cost. Ajusteu els filtres de l'informe o reviseu si el llibre té errors. L'exportació no està disponible fins que l'estat quadri.",
    description:
      "Recovery guidance when cash flow does not reconcile while At Cost is already selected",
  },
  "page.cashFlow.reconciliationTitle": {
    message: "No es pot quadrar el flux de caixa",
    description: "Title for the unsupported cash-flow reconciliation state",
  },
  "page.cashFlow.showClosedAccounts": {
    message: "Mostra les tancades",
    description: "Button label to reveal closed cash accounts",
  },
  "page.cashFlow.statusColumn": {
    message: "Estat",
    description: "Column header for the cash account open/closed status",
  },
  "page.cashFlow.unknownCashFlowRole": {
    message:
      "Valor de cash-flow-role desconegut, s'utilitza el valor per defecte",
    description:
      "Note shown when an account's cash-flow-role metadata value is not a valid role and the default heuristic is used",
  },
};

export default caCashFlow;
