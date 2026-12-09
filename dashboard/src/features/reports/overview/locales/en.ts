import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const enOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "In progress",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Flows",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Net worth by month",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Month",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Asset and liability balances at {date}",
    accountsDescriptionPeriodEnd:
      "Asset and liability balances at the end of the selected period",
    viewPeriodBalanceSheet: "Open the balance sheet for this period",
    allWidgetsHidden:
      "All dashboard modules are hidden. Customize the dashboard to restore one.",
    chartView: "Show chart",
    costBasis: "Cost basis {amount}",
    customize: "Customize",
    customizeDescription:
      "Choose which dashboard modules appear and arrange them for this ledger.",
    financialPosition: "Financial position",
    fromPreviousMonth: "from previous month",
    ledgerNotes: "Ledger notes",
    moneyIn: "Money in",
    moneyMovement: "Money movement",
    moneyOut: "Money out",
    moveDown: "Move down",
    moveUp: "Move up",
    noMovement: "No money movement for this period.",
    nothingOwed: "Nothing owed",
    moreAccounts_one: "{count} more account",
    moreAccounts_other: "{count} more accounts",
    noRecentActivity: "No recent transactions match the current filters.",
    recentActivity: "Recent activity",
    recentActivityError: "Recent transactions could not be loaded.",
    resetLayout: "Reset layout",
    showWidget: "Show module",
    tableView: "Show table",
    topSources: "Top sources",
    topSpending: "Top spending",
    unrealized: "Unrealized {amount}",
    atCostCount_one: "{count} at cost (no price)",
    atCostCount_other: "{count} at cost (no price)",
    holdingPrice: "Price {date}",
    livePrice: "Live price",
    noPrice: "No price",
    notInTotalCount_one: "{count} not in total",
    notInTotalCount_other: "{count} not in total",
    notInTotalTag: "Not in total",
    atCostTag: "At cost",
    priceNotUpdated: "Not updated",
    pricesNotUpdated_one: "{count} price not updated since {date}",
    pricesNotUpdated_other: "{count} prices not updated since {date}",
    updatePrices: "Update prices",
    valuationDetails: "Valuation details",
    valuedAtMarket: "At market value",
    viewAll: "View all",
    viewAllAccounts: "View all accounts",
    dataThrough: "through {date}",
    shownMonth: "Month shown",
    lastEntry: "Last entry {date} ({ago})",
    readMore: "Read more",
    monthsAverage_one: "Previous month",
    monthsAverage_other: "{count}-month average",
    aboveAverage: "{percent} above",
    belowAverage: "{percent} below",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Set up your ledger",
    "page.overview.emptyLedgerDescription":
      "Start with an account, then add your first entry.",
    "page.overview.emptyLedgerReadOnlyTitle": "Empty ledger",
    "page.overview.emptyLedgerReadOnlyDescription":
      "This ledger has no activity yet. You can view its accounts, journal, or source file.",
    "page.overview.emptyLedgerOpenAccountStep": "Open an account",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Create the account you will use for your first transaction.",
    "page.overview.emptyLedgerOpenAccountAction": "Open an account",
    "page.overview.emptyLedgerAddEntryStep": "Add your first entry",
    "page.overview.emptyLedgerAddEntryDescription":
      "Record a transaction in the journal, or edit the Beancount file directly.",
    "page.overview.emptyLedgerAddEntryAction": "Add first entry",
    "page.overview.emptyLedgerEditFileAction": "Edit ledger file",
    "page.overview.filteredEmptyTitle": "No activity for the current filters",
    "page.overview.filteredEmptyDescription":
      "Nothing matches the selected time, account, or expression. Clear the filters to see the full overview.",
  }),
  "page.overview.loading": {
    message: "Loading overview data…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlow": {
    message: "Cash Flow",
    description: "Title for cash flow section",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Loading account roles…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "To cash",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "From cash",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "Amounts are shown in {unit}. Balances in {others} are not included.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Amounts are shown in {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Star",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "Starred",
    description: "Button label indicating the ledger is starred",
  },
};

export default enOverview;
