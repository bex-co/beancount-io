import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const frOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "En cours",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Flux",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Valeur nette par mois",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Mois",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Soldes des actifs et passifs au {date}",
    accountsDescriptionPeriodEnd:
      "Soldes des actifs et passifs à la fin de la période sélectionnée",
    viewPeriodBalanceSheet: "Ouvrir le bilan de cette période",
    allWidgetsHidden:
      "Tous les modules du tableau de bord sont masqués. Personnalisez-le pour en restaurer un.",
    chartView: "Afficher le graphique",
    costBasis: "Prix de revient {amount}",
    customize: "Personnaliser",
    customizeDescription:
      "Choisissez les modules affichés et organisez-les pour ce grand livre.",
    financialPosition: "Situation financière",
    fromPreviousMonth: "depuis le mois précédent",
    ledgerNotes: "Notes du grand livre",
    moneyIn: "Entrées d'argent",
    moneyMovement: "Mouvements d'argent",
    moneyOut: "Sorties d'argent",
    moveDown: "Descendre",
    moveUp: "Monter",
    noMovement: "Aucun mouvement d'argent pour cette période.",
    nothingOwed: "Aucune dette",
    moreAccounts_one: "{count} autre compte",
    moreAccounts_many: "{count} autres comptes",
    moreAccounts_other: "{count} autres comptes",
    noRecentActivity:
      "Aucune transaction récente ne correspond aux filtres actuels.",
    recentActivity: "Activité récente",
    recentActivityError: "Impossible de charger les transactions récentes.",
    resetLayout: "Réinitialiser la disposition",
    showWidget: "Afficher le module",
    tableView: "Afficher le tableau",
    topSources: "Principales sources",
    topSpending: "Principales dépenses",
    unrealized: "Résultat latent {amount}",
    atCostCount_one: "{count} au coût (sans prix)",
    atCostCount_many: "{count} au coût (sans prix)",
    atCostCount_other: "{count} au coût (sans prix)",
    holdingPrice: "Prix {date}",
    livePrice: "Prix en direct",
    noPrice: "Sans prix",
    notInTotalCount_one: "{count} hors total",
    notInTotalCount_many: "{count} hors total",
    notInTotalCount_other: "{count} hors total",
    notInTotalTag: "Hors total",
    atCostTag: "Au coût",
    priceNotUpdated: "Non mis à jour",
    pricesNotUpdated_one: "{count} prix non mis à jour depuis le {date}",
    pricesNotUpdated_many: "{count} prix non mis à jour depuis le {date}",
    pricesNotUpdated_other: "{count} prix non mis à jour depuis le {date}",
    updatePrices: "Mettre à jour les prix",
    valuationDetails: "Détails de la valorisation",
    valuedAtMarket: "À la valeur de marché",
    viewAll: "Tout afficher",
    viewAllAccounts: "Afficher tous les comptes",
    dataThrough: "jusqu’au {date}",
    shownMonth: "Mois affiché",
    lastEntry: "Dernière écriture le {date} ({ago})",
    readMore: "Lire la suite",
    monthsAverage_one: "Mois précédent",
    monthsAverage_many: "Moyenne sur {count} mois",
    monthsAverage_other: "Moyenne sur {count} mois",
    aboveAverage: "{percent} au-dessus",
    belowAverage: "{percent} en dessous",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Configurez votre grand livre",
    "page.overview.emptyLedgerDescription":
      "Commencez par un compte, puis ajoutez votre première écriture.",
    "page.overview.emptyLedgerReadOnlyTitle": "Grand livre vide",
    "page.overview.emptyLedgerReadOnlyDescription":
      "Ce grand livre n’a encore aucune activité. Vous pouvez consulter ses comptes, son journal ou son fichier source.",
    "page.overview.emptyLedgerOpenAccountStep": "Ouvrez un compte",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Créez le compte que vous utiliserez pour votre première transaction.",
    "page.overview.emptyLedgerOpenAccountAction": "Ouvrir un compte",
    "page.overview.emptyLedgerAddEntryStep": "Ajoutez votre première écriture",
    "page.overview.emptyLedgerAddEntryDescription":
      "Enregistrez une transaction dans le journal ou modifiez directement le fichier Beancount.",
    "page.overview.emptyLedgerAddEntryAction": "Ajouter la première écriture",
    "page.overview.emptyLedgerEditFileAction":
      "Modifier le fichier du grand livre",
    "page.overview.filteredEmptyTitle":
      "Aucune activité pour les filtres actuels",
    "page.overview.filteredEmptyDescription":
      "Rien ne correspond à la période, au compte ou à l'expression sélectionnés. Effacez les filtres pour voir l'aperçu complet.",
  }),
  "page.overview.cashFlow": {
    message: "Flux de trésorerie",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Chargement des données de synthèse...",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Chargement des rôles des comptes…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "Versé en trésorerie",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "Puisé dans la trésorerie",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "Les montants sont affichés en {unit}. Les soldes en {others} ne sont pas inclus.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Les montants sont affichés en {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Étoile",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "Avec étoile",
    description: "Button label indicating the ledger is starred",
  },
};

export default frOverview;
