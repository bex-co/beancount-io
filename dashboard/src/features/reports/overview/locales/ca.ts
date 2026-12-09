import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const caOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "En curs",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Fluxos",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Patrimoni net per mes",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Mes",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Saldos d'actiu i passiu a {date}",
    accountsDescriptionPeriodEnd:
      "Saldos d'actiu i passiu al final del període seleccionat",
    viewPeriodBalanceSheet: "Obre el balanç d'aquest període",
    allWidgetsHidden:
      "Tots els mòduls del tauler estan ocults. Personalitzeu el tauler per restaurar-ne un.",
    chartView: "Mostra el gràfic",
    costBasis: "Cost d'adquisició {amount}",
    customize: "Personalitza",
    customizeDescription:
      "Trieu quins mòduls es mostren i ordeneu-los per a aquest llibre.",
    financialPosition: "Posició financera",
    fromPreviousMonth: "respecte del mes anterior",
    ledgerNotes: "Notes del llibre",
    moneyIn: "Entrades",
    moneyMovement: "Moviment de diners",
    moneyOut: "Sortides",
    moveDown: "Mou avall",
    moveUp: "Mou amunt",
    noMovement: "No hi ha moviment de diners en aquest període.",
    nothingOwed: "Sense deutes",
    moreAccounts_one: "{count} compte més",
    moreAccounts_many: "{count} comptes més",
    moreAccounts_other: "{count} comptes més",
    noRecentActivity:
      "Cap transacció recent coincideix amb els filtres actuals.",
    recentActivity: "Activitat recent",
    recentActivityError: "No s'han pogut carregar les transaccions recents.",
    resetLayout: "Restableix la disposició",
    showWidget: "Mostra el mòdul",
    tableView: "Mostra la taula",
    topSources: "Fonts principals",
    topSpending: "Despeses principals",
    unrealized: "Resultat no realitzat {amount}",
    atCostCount_one: "{count} al cost (sense preu)",
    atCostCount_many: "{count} al cost (sense preu)",
    atCostCount_other: "{count} al cost (sense preu)",
    holdingPrice: "Preu {date}",
    livePrice: "Preu en directe",
    noPrice: "Sense preu",
    notInTotalCount_one: "{count} fora del total",
    notInTotalCount_many: "{count} fora del total",
    notInTotalCount_other: "{count} fora del total",
    notInTotalTag: "Fora del total",
    atCostTag: "A cost",
    priceNotUpdated: "No actualitzat",
    pricesNotUpdated_one: "{count} preu sense actualitzar des del {date}",
    pricesNotUpdated_many: "{count} preus sense actualitzar des del {date}",
    pricesNotUpdated_other: "{count} preus sense actualitzar des del {date}",
    updatePrices: "Actualitza els preus",
    valuationDetails: "Detalls de la valoració",
    valuedAtMarket: "A valor de mercat",
    viewAll: "Mostra-ho tot",
    viewAllAccounts: "Mostra tots els comptes",
    dataThrough: "fins al {date}",
    shownMonth: "Mes mostrat",
    lastEntry: "Últim assentament: {date} ({ago})",
    readMore: "Llegiu-ne més",
    monthsAverage_one: "Mes anterior",
    monthsAverage_many: "Mitjana de {count} mesos",
    monthsAverage_other: "Mitjana de {count} mesos",
    aboveAverage: "{percent} per sobre",
    belowAverage: "{percent} per sota",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Configura el llibre major",
    "page.overview.emptyLedgerDescription":
      "Comenceu amb un compte i després afegiu el primer assentament.",
    "page.overview.emptyLedgerReadOnlyTitle": "Llibre major buit",
    "page.overview.emptyLedgerReadOnlyDescription":
      "Aquest llibre major encara no té activitat. Podeu consultar els comptes, el diari o el fitxer font.",
    "page.overview.emptyLedgerOpenAccountStep": "Obre un compte",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Creeu el compte que fareu servir per a la primera transacció.",
    "page.overview.emptyLedgerOpenAccountAction": "Obre un compte",
    "page.overview.emptyLedgerAddEntryStep": "Afegeix el primer assentament",
    "page.overview.emptyLedgerAddEntryDescription":
      "Registreu una transacció al diari o editeu directament el fitxer Beancount.",
    "page.overview.emptyLedgerAddEntryAction": "Afegeix el primer assentament",
    "page.overview.emptyLedgerEditFileAction": "Edita el fitxer del llibre",
    "page.overview.filteredEmptyTitle":
      "Sense activitat amb els filtres actuals",
    "page.overview.filteredEmptyDescription":
      "Res no coincideix amb el temps, el compte o l'expressió seleccionats. Esborreu els filtres per veure la vista general completa.",
  }),
  "page.overview.cashFlow": {
    message: "Flux de caixa",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Carregant les dades del resum…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Carregant els rols dels comptes…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "A l’efectiu",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "De l’efectiu",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "Els imports es mostren en {unit}. Els saldos en {others} no s'hi inclouen.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Els imports es mostren en {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Estrella",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "Amb estrella",
    description: "Button label indicating the ledger is starred",
  },
};

export default caOverview;
