import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const skOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "Prebieha",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Toky",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Čisté imanie podľa mesiacov",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Mesiac",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Zostatky aktív a pasív k {date}",
    accountsDescriptionPeriodEnd:
      "Zostatky aktív a pasív ku koncu zvoleného obdobia",
    viewPeriodBalanceSheet: "Otvoriť súvahu za toto obdobie",
    allWidgetsHidden:
      "Všetky moduly nástenky sú skryté. Prispôsobte nástenku a niektorý obnovte.",
    chartView: "Zobraziť graf",
    costBasis: "Obstarávacia cena {amount}",
    customize: "Prispôsobiť",
    customizeDescription:
      "Vyberte zobrazené moduly a usporiadajte ich pre túto účtovnú knihu.",
    financialPosition: "Finančná pozícia",
    fromPreviousMonth: "oproti predchádzajúcemu mesiacu",
    ledgerNotes: "Poznámky ku knihe",
    moneyIn: "Príjmy",
    moneyMovement: "Pohyb peňazí",
    moneyOut: "Výdavky",
    moveDown: "Posunúť nadol",
    moveUp: "Posunúť nahor",
    noMovement: "V tomto období nebol žiadny pohyb peňazí.",
    nothingOwed: "Žiadne záväzky",
    moreAccounts_one: "Ďalší {count} účet",
    moreAccounts_few: "Ďalšie {count} účty",
    moreAccounts_many: "Ďalšieho {count} účtu",
    moreAccounts_other: "Ďalších {count} účtov",
    noRecentActivity:
      "Aktuálnym filtrom nezodpovedajú žiadne nedávne transakcie.",
    recentActivity: "Nedávna aktivita",
    recentActivityError: "Nedávne transakcie sa nepodarilo načítať.",
    resetLayout: "Obnoviť rozloženie",
    showWidget: "Zobraziť modul",
    tableView: "Zobraziť tabuľku",
    topSources: "Hlavné zdroje",
    topSpending: "Najväčšie výdavky",
    unrealized: "Nerealizovaný výsledok {amount}",
    atCostCount_one: "{count} v obstarávacej cene (bez ceny)",
    atCostCount_few: "{count} v obstarávacej cene (bez ceny)",
    atCostCount_many: "{count} v obstarávacej cene (bez ceny)",
    atCostCount_other: "{count} v obstarávacej cene (bez ceny)",
    holdingPrice: "Cena {date}",
    livePrice: "Živá cena",
    noPrice: "Bez ceny",
    notInTotalCount_one: "{count} mimo súčtu",
    notInTotalCount_few: "{count} mimo súčtu",
    notInTotalCount_many: "{count} mimo súčtu",
    notInTotalCount_other: "{count} mimo súčtu",
    notInTotalTag: "Mimo súčtu",
    atCostTag: "V obstarávacej cene",
    priceNotUpdated: "Neaktualizovaná",
    pricesNotUpdated_one: "{count} cena neaktualizovaná od {date}",
    pricesNotUpdated_few: "{count} ceny neaktualizované od {date}",
    pricesNotUpdated_many: "{count} ceny neaktualizované od {date}",
    pricesNotUpdated_other: "{count} cien neaktualizovaných od {date}",
    updatePrices: "Aktualizovať ceny",
    valuationDetails: "Podrobnosti ocenenia",
    valuedAtMarket: "V trhovej hodnote",
    viewAll: "Zobraziť všetko",
    viewAllAccounts: "Zobraziť všetky účty",
    dataThrough: "do {date}",
    shownMonth: "Zobrazený mesiac",
    lastEntry: "Posledný záznam {date} ({ago})",
    readMore: "Čítať ďalej",
    monthsAverage_one: "Predchádzajúci mesiac",
    monthsAverage_few: "Priemer za {count} mesiace",
    monthsAverage_many: "Priemer za {count} mesiaca",
    monthsAverage_other: "Priemer za {count} mesiacov",
    aboveAverage: "o {percent} viac",
    belowAverage: "o {percent} menej",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Nastavte účtovnú knihu",
    "page.overview.emptyLedgerDescription":
      "Začnite účtom a potom pridajte prvý záznam.",
    "page.overview.emptyLedgerReadOnlyTitle": "Prázdna účtovná kniha",
    "page.overview.emptyLedgerReadOnlyDescription":
      "Táto účtovná kniha zatiaľ nemá žiadnu aktivitu. Môžete si pozrieť účty, denník alebo zdrojový súbor.",
    "page.overview.emptyLedgerOpenAccountStep": "Otvorte účet",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Vytvorte účet, ktorý použijete pri prvej transakcii.",
    "page.overview.emptyLedgerOpenAccountAction": "Otvoriť účet",
    "page.overview.emptyLedgerAddEntryStep": "Pridajte prvý záznam",
    "page.overview.emptyLedgerAddEntryDescription":
      "Zaúčtujte transakciu v denníku alebo upravte súbor Beancount priamo.",
    "page.overview.emptyLedgerAddEntryAction": "Pridať prvý záznam",
    "page.overview.emptyLedgerEditFileAction": "Upraviť súbor knihy",
    "page.overview.filteredEmptyTitle": "Žiadna aktivita pre aktuálne filtre",
    "page.overview.filteredEmptyDescription":
      "Nič nezodpovedá vybranému času, účtu alebo výrazu. Vymažte filtre, aby ste videli celý prehľad.",
  }),
  "page.overview.cashFlow": {
    message: "Peňažný tok",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Načítavam údaje prehľadu...",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Načítavajú sa roly účtov…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "Do hotovosti",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "Z hotovosti",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message: "Sumy sú zobrazené v {unit}. Zostatky v {others} nie sú zahrnuté.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Sumy sú zobrazené v {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Hviezda",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "S hviezdou",
    description: "Button label indicating the ledger is starred",
  },
};

export default skOverview;
