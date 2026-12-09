import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const nlOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "Lopend",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Geldstromen",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Nettovermogen per maand",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Maand",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Saldi van activa en passiva op {date}",
    accountsDescriptionPeriodEnd:
      "Saldi van activa en passiva aan het einde van de gekozen periode",
    viewPeriodBalanceSheet: "De balans voor deze periode openen",
    allWidgetsHidden:
      "Alle dashboardmodules zijn verborgen. Pas het dashboard aan om er een te herstellen.",
    chartView: "Grafiek tonen",
    costBasis: "Kostprijs {amount}",
    customize: "Aanpassen",
    customizeDescription:
      "Kies welke modules verschijnen en rangschik ze voor dit grootboek.",
    financialPosition: "Financiële positie",
    fromPreviousMonth: "ten opzichte van vorige maand",
    ledgerNotes: "Grootboeknotities",
    moneyIn: "Geld in",
    moneyMovement: "Geldbeweging",
    moneyOut: "Geld uit",
    moveDown: "Omlaag verplaatsen",
    moveUp: "Omhoog verplaatsen",
    noMovement: "Geen geldbeweging in deze periode.",
    nothingOwed: "Geen schulden",
    moreAccounts_one: "Nog {count} rekening",
    moreAccounts_other: "Nog {count} rekeningen",
    noRecentActivity: "Geen recente transacties passen bij de huidige filters.",
    recentActivity: "Recente activiteit",
    recentActivityError: "Recente transacties konden niet worden geladen.",
    resetLayout: "Indeling herstellen",
    showWidget: "Module tonen",
    tableView: "Tabel tonen",
    topSources: "Belangrijkste bronnen",
    topSpending: "Grootste uitgaven",
    unrealized: "Ongerealiseerd {amount}",
    atCostCount_one: "{count} tegen kostprijs (geen prijs)",
    atCostCount_other: "{count} tegen kostprijs (geen prijs)",
    holdingPrice: "Prijs {date}",
    livePrice: "Live prijs",
    noPrice: "Geen prijs",
    notInTotalCount_one: "{count} niet in totaal",
    notInTotalCount_other: "{count} niet in totaal",
    notInTotalTag: "Niet in totaal",
    atCostTag: "Tegen kostprijs",
    priceNotUpdated: "Niet bijgewerkt",
    pricesNotUpdated_one: "{count} prijs niet bijgewerkt sinds {date}",
    pricesNotUpdated_other: "{count} prijzen niet bijgewerkt sinds {date}",
    updatePrices: "Prijzen bijwerken",
    valuationDetails: "Waarderingsdetails",
    valuedAtMarket: "Tegen marktwaarde",
    viewAll: "Alles bekijken",
    viewAllAccounts: "Alle rekeningen bekijken",
    dataThrough: "tot en met {date}",
    shownMonth: "Getoonde maand",
    lastEntry: "Laatste boeking {date} ({ago})",
    readMore: "Lees meer",
    monthsAverage_one: "Vorige maand",
    monthsAverage_other: "Gemiddelde van {count} maanden",
    aboveAverage: "{percent} hoger",
    belowAverage: "{percent} lager",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Stel je grootboek in",
    "page.overview.emptyLedgerDescription":
      "Begin met een rekening en voeg daarna je eerste boeking toe.",
    "page.overview.emptyLedgerReadOnlyTitle": "Leeg grootboek",
    "page.overview.emptyLedgerReadOnlyDescription":
      "Dit grootboek bevat nog geen activiteit. Je kunt de rekeningen, het journaal of het bronbestand bekijken.",
    "page.overview.emptyLedgerOpenAccountStep": "Open een rekening",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Maak de rekening die je voor je eerste transactie gebruikt.",
    "page.overview.emptyLedgerOpenAccountAction": "Rekening openen",
    "page.overview.emptyLedgerAddEntryStep": "Voeg je eerste boeking toe",
    "page.overview.emptyLedgerAddEntryDescription":
      "Boek een transactie in het journaal of bewerk het Beancount-bestand rechtstreeks.",
    "page.overview.emptyLedgerAddEntryAction": "Eerste boeking toevoegen",
    "page.overview.emptyLedgerEditFileAction": "Grootboekbestand bewerken",
    "page.overview.filteredEmptyTitle":
      "Geen activiteit voor de huidige filters",
    "page.overview.filteredEmptyDescription":
      "Niets komt overeen met de geselecteerde tijd, rekening of expressie. Wis de filters om het volledige overzicht te zien.",
  }),
  "page.overview.cashFlow": {
    message: "Kasstromen",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Overzichtsgegevens laden…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Rekeningrollen laden…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "Naar liquide middelen",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "Uit liquide middelen",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "Bedragen worden weergegeven in {unit}. Saldi in {others} zijn niet inbegrepen.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Bedragen worden weergegeven in {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Ster",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "Met ster",
    description: "Button label indicating the ledger is starred",
  },
};

export default nlOverview;
