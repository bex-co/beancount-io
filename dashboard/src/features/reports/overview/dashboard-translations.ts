import { PLURAL_SUFFIX } from "@/i18n/plural";

export interface DashboardTranslationEntry {
  message: string;
  description: string;
}

const descriptions = {
  accountsDescriptionAt:
    "Account-balance card description under a Time filter; {date} is the period's last day",
  accountsDescriptionPeriodEnd:
    "Account-balance card description under a relative Time filter whose last day is not shown",
  viewPeriodBalanceSheet:
    "Link from the account-balance card to the Balance Sheet for the filtered period",
  allWidgetsHidden: "Empty state when every dashboard module is hidden",
  chartView: "Accessible label for switching a financial card to chart view",
  costBasis:
    "The net worth valued at cost, shown beside its market value. {amount} is an amount with its currency",
  customize: "Button and panel title for dashboard customization",
  customizeDescription: "Description for dashboard customization controls",
  financialPosition: "Heading for net worth and account balances",
  fromPreviousMonth: "Label for a change compared with the previous month",
  ledgerNotes: "Label for the ledger README dashboard module",
  moneyIn: "Title for monthly income flow",
  moneyMovement: "Heading for monthly income and spending",
  moneyOut: "Title for monthly expense flow",
  moveDown: "Accessible label for moving a dashboard module down",
  moveUp: "Accessible label for moving a dashboard module up",
  noMovement: "Empty state for a month without income or expenses",
  nothingOwed:
    "Shown under the Liabilities heading of the Accounts card when the ledger owes nothing",
  moreAccounts:
    "Under a list of an account side's largest balances: how many of that side's accounts are not listed; {count} is the number",
  noRecentActivity: "Empty state for recent transactions",
  recentActivity: "Heading for recent journal transactions",
  recentActivityError: "Error state for recent transactions",
  resetLayout: "Button to restore the default dashboard layout",
  showWidget: "Accessible label for showing a dashboard module",
  tableView: "Accessible label for switching a financial card to table view",
  topSources: "Heading for the largest income accounts",
  topSpending: "Heading for the largest expense accounts",
  unrealized:
    "Market value minus cost basis of the net worth, signed. {amount} is an amount with its currency",
  atCostCount:
    "Status count of holdings valued at cost because they have no price",
  holdingPrice: "Latest price date of one holding in the valuation details",
  livePrice:
    "Tag for a holding priced by a managed Beancount.io live price feed",
  noPrice: "Shown for a holding that has no price",
  notInTotalCount: "Status count of holdings left out of the net worth total",
  notInTotalTag: "Tag for a holding left out of the net worth total",
  atCostTag: "Tag for a holding valued at cost for lack of a price",
  priceNotUpdated:
    "Marker for a holding whose price has not been updated for longer than usual",
  pricesNotUpdated:
    "Status count of prices not updated for longer than usual, with the oldest date",
  updatePrices: "Link from the valuation details to the Commodities page",
  valuationDetails:
    "Title and accessible label of the net worth valuation details",
  valuedAtMarket:
    "Basis label for a net worth whose holdings are valued at market prices",
  viewAll: "Link label to open the complete related report",
  viewAllAccounts: "Link from the account-balance card to the account list",
  dataThrough:
    "Marks a month whose data ends before the month does; {date} is the ledger's last day with data",
  shownMonth:
    "Accessible label of the control that steps the month the whole overview shows",
  readMore:
    "Button that expands the ledger's README notes from their opening lines to the whole text",
  lastEntry:
    "Shown when a ledger's data stopped long ago. {date} is its last entry's date, {ago} how long ago that was, e.g. 9 years ago",
  monthsAverage:
    "Label for the average of the preceding months a month is compared with; {count} is how many (1 to 3)",
  aboveAverage:
    "How far a month's total is above that average; {percent} is the difference",
  belowAverage:
    "How far a month's total is below that average; {percent} is the difference",
} as const;

type DashboardTranslationKey = keyof typeof descriptions;
/** Keys whose message is a count, written once per plural category. */
type PluralKey =
  | "atCostCount"
  | "monthsAverage"
  | "moreAccounts"
  | "notInTotalCount"
  | "pricesNotUpdated";
type PluralCategory = "one" | "two" | "few" | "many";

/**
 * Plural keys are flat `key_<category>` entries, as i18next resolves them from
 * `{ count }`, carrying exactly the categories each language uses
 * (`Intl.PluralRules`); `src/i18n/__tests__/plural.test.ts` fails on a missing
 * or extra one. Every other key keeps strict parity across languages.
 */
type DashboardMessages = {
  [K in Exclude<DashboardTranslationKey, PluralKey>]: string;
} & { [K in PluralKey as `${K}_other`]: string } & {
  [K in PluralKey as `${K}_${PluralCategory}`]?: string;
};

export function buildDashboardTranslations(
  messages: DashboardMessages,
): Record<string, DashboardTranslationEntry> {
  return Object.fromEntries(
    Object.entries(messages).map(([key, message]) => [
      `page.overview.${key}`,
      {
        message,
        description:
          descriptions[
            key.replace(PLURAL_SUFFIX, "") as DashboardTranslationKey
          ],
      },
    ]),
  );
}
