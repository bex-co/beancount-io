export interface TranslationEntry {
  message: string;
  description: string;
}

const skCashFlow: Record<string, TranslationEntry> = {
  "page.cashFlow.accountClosed": {
    message: "Uzavretý",
    description: "Status label for a closed cash account",
  },
  "page.cashFlow.accountColumn": {
    message: "Účet",
    description: "Column header for the cash account name",
  },
  "page.cashFlow.accountOpen": {
    message: "Otvorený",
    description: "Status label for an open cash account",
  },
  "page.cashFlow.balanceColumn": {
    message: "Zostatok",
    description: "Column header for the cash account balance",
  },
  "page.cashFlow.byActivity": {
    message: "Podľa činnosti",
    description: "Tab label for the per-activity cash flow chart",
  },
  "page.cashFlow.byActivityDescription": {
    message:
      "Prevádzkové, investičné a finančné peňažné toky pre {ledgerName} za interval",
    description: "Description for the per-activity cash flow chart",
  },
  "page.cashFlow.cashAccountsDescription": {
    message:
      "Účty považované pri zostavovaní tohto výkazu za peňažné prostriedky a ich ekvivalenty.",
    description: "Description for the cash and equivalents status panel",
  },
  "page.cashFlow.cashAccountsTitle": {
    message: "Peňažné prostriedky a ich ekvivalenty v tejto správe",
    description: "Title for the cash and equivalents status panel",
  },
  "page.cashFlow.classificationDocLink": {
    message: "Ako sa klasifikujú účty",
    description:
      "Link text in the cash flow page header that opens the documentation on classifying accounts with cash-flow-role",
  },
  "page.cashFlow.closingCash": {
    message: "Peňažné prostriedky a ich ekvivalenty na konci obdobia",
    description: "Label for the closing cash and cash equivalents balance",
  },
  "page.cashFlow.declaredRoleBadge": {
    message: "deklarované",
    description:
      "Marker shown next to cash-flow rows whose activity classification is declared in the ledger",
  },
  "page.cashFlow.declaredRoleTooltip": {
    message: "Aktivita deklarovaná v hlavnej knihe cez metadáta cash-flow-role",
    description:
      "Tooltip for the declared marker explaining the classification comes from cash-flow-role metadata in the ledger",
  },
  "page.cashFlow.financing": {
    message: "Finančná činnosť",
    description: "Section title for financing cash flows",
  },
  "page.cashFlow.hideClosedAccounts": {
    message: "Skryť uzavreté",
    description: "Button label to hide closed cash accounts",
  },
  "page.cashFlow.investing": {
    message: "Investičná činnosť",
    description: "Section title for investing cash flows",
  },
  "page.cashFlow.netCashFlow": {
    message: "Čistý peňažný tok",
    description: "Tab label for the net cash flow chart",
  },
  "page.cashFlow.netCashFlowDescription": {
    message: "Sledujte čistý peňažný tok {ledgerName} podľa mien v čase",
    description: "Description for the net cash flow chart",
  },
  "page.cashFlow.netChangeInCash": {
    message: "Čistá zmena peňažných prostriedkov a ich ekvivalentov",
    description: "Label for the net change in cash and cash equivalents",
  },
  "page.cashFlow.netChangeDescription": {
    message:
      "Peňažné prostriedky a ich ekvivalenty na začiatku a na konci obdobia pre {ledgerName} s čistou zmenou za obdobie",
    description: "Description for the net change in cash summary card",
  },
  "page.cashFlow.netChangeWithRoundingDescription": {
    message:
      "Peňažné prostriedky a ich ekvivalenty na začiatku a na konci obdobia pre {ledgerName} s čistou zmenou za obdobie. Rozdiel zo zaokrúhlenia je zaokrúhlenie obstarávacej ceny, ktoré Beancount pripúšťa v rámci tolerancie každej transakcie: je súčasťou čistej zmeny, ale nepatrí k žiadnej činnosti.",
    description:
      "Description for the net change in cash summary card when it shows a rounding residual line: the cost rounding Beancount accepts in each transaction, which moved no cash and belongs to no operating, investing or financing activity",
  },
  "page.cashFlow.noCashAccounts": {
    message:
      "Žiadny účet v {assets} nemá názov ako {names} a žiadny nedeklaruje {role} vo svojej direktíve otvorenia. Pridajte {role} pod direktívu otvorenia každého bankového účtu alebo peňaženky.",
    description:
      'Cash flow empty state when the ledger has accounts but none counts as cash; {assets} is the ledger\'s own assets root name, {names} the account names the cash rule looks for (kept as written), and {role} the literal cash-flow-role: "cash" metadata line',
  },
  "page.cashFlow.noCashAccountsTitle": {
    message: "Žiadny účet sa nepočíta ako peňažné prostriedky",
    description:
      "Cash flow empty state title when no account in the ledger counts as cash",
  },
  "page.cashFlow.noData": {
    message:
      "Pre tento účtovný denník sa nenašli žiadne údaje o peňažných tokoch.",
    description: "Empty state message for cash flow statement",
  },
  "page.cashFlow.noDataMatchFilters": {
    message: "Aktuálnym filtrom nezodpovedajú žiadne údaje o peňažných tokoch.",
    description: "Empty cash flow statement when ledger filters are active",
  },
  "page.cashFlow.openingCash": {
    message: "Peňažné prostriedky a ich ekvivalenty na začiatku obdobia",
    description: "Label for the opening cash and cash equivalents balance",
  },
  "page.cashFlow.operating": {
    message: "Prevádzková činnosť",
    description: "Section title for operating cash flows",
  },
  "page.cashFlow.pricedExchangeDescription": {
    message:
      "Výkaz peňažných tokov číta každú sumu v obstarávacej cene, ale v {exchanges} sa peniaze zamenili za inú menu za cenu, takže činnosti nevysvetľujú zmenu peňažných prostriedkov. Vyberte iné obdobie alebo si pozrite súvahu. Export nie je dostupný, kým sa výkaz nezhoduje.",
    description:
      "Refusal when the period holds an exchange of cash between currencies at a price; {exchanges} lists each such transaction as its ISO date and its narration in parentheses",
  },
  "page.cashFlow.reconciliationDescription": {
    message:
      "Zvolený prepočet alebo filtre nezodpovedajú zaznamenaným pohybom peňažných prostriedkov. Skúste {atCost} alebo upravte filtre výkazu. Export nie je dostupný, kým sa výkaz nezosúladí.",
    description:
      "Recovery guidance when conversion or filtering prevents cash-flow reconciliation",
  },
  "page.cashFlow.reconciliationDescriptionAtCost": {
    message:
      "Zaznamenané pohyby v tomto období sa pri obstarávacej cene nezhodujú s peňažnými účtami. Upravte filtre výkazu alebo skontrolujte chyby v knihe. Export nie je dostupný, kým sa výkaz nezhoduje.",
    description:
      "Recovery guidance when cash flow does not reconcile while At Cost is already selected",
  },
  "page.cashFlow.reconciliationTitle": {
    message: "Peňažný tok nie je možné zosúladiť",
    description: "Title for the unsupported cash-flow reconciliation state",
  },
  "page.cashFlow.showClosedAccounts": {
    message: "Zobraziť uzavreté",
    description: "Button label to reveal closed cash accounts",
  },
  "page.cashFlow.statusColumn": {
    message: "Stav",
    description: "Column header for the cash account open/closed status",
  },
  "page.cashFlow.unknownCashFlowRole": {
    message: "Neznáma hodnota cash-flow-role, použije sa predvolená hodnota",
    description:
      "Note shown when an account's cash-flow-role metadata value is not a valid role and the default heuristic is used",
  },
};

export default skCashFlow;
