import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const deOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "Laufend",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Zahlungsströme",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Nettovermögen nach Monat",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Monat",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Salden der Aktiv- und Passivkonten zum {date}",
    accountsDescriptionPeriodEnd:
      "Salden der Aktiv- und Passivkonten am Ende des gewählten Zeitraums",
    viewPeriodBalanceSheet: "Bilanz für diesen Zeitraum öffnen",
    allWidgetsHidden:
      "Alle Dashboard-Module sind ausgeblendet. Passen Sie das Dashboard an, um eines wiederherzustellen.",
    chartView: "Diagramm anzeigen",
    costBasis: "Anschaffungskosten {amount}",
    customize: "Anpassen",
    customizeDescription:
      "Wählen Sie die sichtbaren Module und ordnen Sie sie für dieses Hauptbuch an.",
    financialPosition: "Finanzlage",
    fromPreviousMonth: "gegenüber dem Vormonat",
    ledgerNotes: "Hauptbuchnotizen",
    moneyIn: "Geldeingang",
    moneyMovement: "Geldbewegung",
    moneyOut: "Geldausgang",
    moveDown: "Nach unten verschieben",
    moveUp: "Nach oben verschieben",
    noMovement: "Keine Geldbewegung in diesem Zeitraum.",
    nothingOwed: "Keine Verbindlichkeiten",
    moreAccounts_one: "{count} weiteres Konto",
    moreAccounts_other: "{count} weitere Konten",
    noRecentActivity: "Keine aktuellen Transaktionen entsprechen den Filtern.",
    recentActivity: "Letzte Aktivitäten",
    recentActivityError:
      "Die letzten Transaktionen konnten nicht geladen werden.",
    resetLayout: "Layout zurücksetzen",
    showWidget: "Modul anzeigen",
    tableView: "Tabelle anzeigen",
    topSources: "Größte Quellen",
    topSpending: "Größte Ausgaben",
    unrealized: "Nicht realisiert {amount}",
    atCostCount_one: "{count} zu Anschaffungskosten (kein Preis)",
    atCostCount_other: "{count} zu Anschaffungskosten (kein Preis)",
    holdingPrice: "Preis {date}",
    livePrice: "Live-Preis",
    noPrice: "Kein Preis",
    notInTotalCount_one: "{count} nicht in der Summe",
    notInTotalCount_other: "{count} nicht in der Summe",
    notInTotalTag: "Nicht in der Summe",
    atCostTag: "Zu Anschaffungskosten",
    priceNotUpdated: "Nicht aktualisiert",
    pricesNotUpdated_one: "{count} Preis seit {date} nicht aktualisiert",
    pricesNotUpdated_other: "{count} Preise seit {date} nicht aktualisiert",
    updatePrices: "Preise aktualisieren",
    valuationDetails: "Bewertungsdetails",
    valuedAtMarket: "Zum Marktwert",
    viewAll: "Alle anzeigen",
    viewAllAccounts: "Alle Konten anzeigen",
    dataThrough: "bis {date}",
    shownMonth: "Angezeigter Monat",
    lastEntry: "Letzte Buchung {date} ({ago})",
    readMore: "Weiterlesen",
    monthsAverage_one: "Vormonat",
    monthsAverage_other: "Schnitt der letzten {count} Monate",
    aboveAverage: "{percent} darüber",
    belowAverage: "{percent} darunter",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Hauptbuch einrichten",
    "page.overview.emptyLedgerDescription":
      "Beginnen Sie mit einem Konto und fügen Sie dann den ersten Eintrag hinzu.",
    "page.overview.emptyLedgerReadOnlyTitle": "Leeres Hauptbuch",
    "page.overview.emptyLedgerReadOnlyDescription":
      "Dieses Hauptbuch enthält noch keine Aktivität. Sie können Konten, Journal oder Quelldatei ansehen.",
    "page.overview.emptyLedgerOpenAccountStep": "Konto eröffnen",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Erstellen Sie das Konto für Ihre erste Transaktion.",
    "page.overview.emptyLedgerOpenAccountAction": "Konto eröffnen",
    "page.overview.emptyLedgerAddEntryStep": "Ersten Eintrag hinzufügen",
    "page.overview.emptyLedgerAddEntryDescription":
      "Erfassen Sie eine Transaktion im Journal oder bearbeiten Sie die Beancount-Datei direkt.",
    "page.overview.emptyLedgerAddEntryAction": "Ersten Eintrag hinzufügen",
    "page.overview.emptyLedgerEditFileAction": "Hauptbuchdatei bearbeiten",
    "page.overview.filteredEmptyTitle":
      "Keine Aktivität für die aktuellen Filter",
    "page.overview.filteredEmptyDescription":
      "Nichts entspricht dem ausgewählten Zeitraum, Konto oder Ausdruck. Filter löschen, um die vollständige Übersicht zu sehen.",
  }),
  "page.overview.cashFlow": {
    message: "Cashflow",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Übersichtsdaten werden geladen…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Kontorollen werden geladen…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "In Barmittel",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "Aus Barmitteln",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "Beträge werden in {unit} angezeigt. Bestände in {others} sind nicht enthalten.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Beträge werden in {unit} angezeigt.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Stern",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "Mit Stern versehen",
    description: "Button label indicating the ledger is starred",
  },
};

export default deOverview;
