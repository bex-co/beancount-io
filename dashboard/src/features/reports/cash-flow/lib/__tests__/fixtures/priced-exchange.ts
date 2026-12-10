/**
 * w5/1521's ledger, read at cost as the hosted engine serves it:
 *
 *     2025-01-02 * "opening"   Checking 5000.00 USD, EurBank 2000.00 EUR
 *     2025-03-10 * "buy euros"
 *       Assets:EurBank    1000.00 EUR @ 1.10 USD
 *       Assets:Checking  -1100.00 USD
 *     2025-06-10 * "dinner billed in euros"
 *       Expenses:Travel     50.00 EUR @ 1.12 USD
 *       Assets:Checking    -56.00 USD
 *
 * A price is not a cost, so each priced leg reads in its own units, and a
 * time filter's clamp books the period's residue to the conversions account
 * on its last day (`?time=2025-06`: +56.00 USD / -50.00 EUR).
 */

export const CONVERSIONS = "Equity:Conversions:Current";

/** The journal item of each priced transaction, as `getLedgerJournal` serves it. */
export const BUY_EUROS = journalItem("2025-03-10", "buy euros", [
  ["Assets:EurBank", "1000.00", "EUR", { number: "1.10", currency: "USD" }],
  ["Assets:Checking", "-1100.00", "USD", null],
]);
export const DINNER = journalItem("2025-06-10", "dinner billed in euros", [
  ["Expenses:Travel", "50.00", "EUR", { number: "1.12", currency: "USD" }],
  ["Assets:Checking", "-56.00", "USD", null],
]);

function journalItem(
  date: string,
  narration: string,
  postings: Array<
    [string, string, string, { number: string; currency: string } | null]
  >,
) {
  return {
    entry_hash: `hash-${date}`,
    directive_type: "Transaction",
    date,
    meta: {},
    flag: "*",
    payee: null,
    narration,
    postings: postings.map(([account, number, currency, price]) => ({
      account,
      units: { number, currency },
      cost: null,
      price,
      meta: {},
      flag: null,
    })),
    tags: [],
    links: [],
  };
}

function cashLeaf(account: string, balance: Record<string, string>) {
  return {
    __typename: "SerializableTreeNode" as const,
    account,
    balance,
    balanceChildren: balance,
    children: [],
    cost: null,
    costChildren: null,
    hasTxns: true,
  };
}

/** Each month's at-cost changes, and checking at its end. */
const MONTHS = {
  "2025-03": {
    date: "2025-03-31",
    expenses: {},
    assets: {
      "Assets:EurBank": { EUR: "1000.00" },
      "Assets:Checking": { USD: "-1100.00" },
    },
    conversions: { USD: "1100.00", EUR: "-1000.00" },
    checking: "3900.00",
  },
  "2025-06": {
    date: "2025-06-30",
    expenses: { "Expenses:Travel": { EUR: "50.00" } },
    assets: { "Assets:Checking": { USD: "-56.00" } },
    conversions: { USD: "56.00", EUR: "-50.00" },
    checking: "3844.00",
  },
};

/** One root's interval series; the page reads its accounts' changes only. */
function series(
  date: string,
  accountBalances: Record<string, Record<string, string>>,
) {
  return [{ date, balance: {}, accountBalances }];
}

/** The Cash Flow read of `?time=2025-06` or `?time=2025-03`, at cost. */
export function pricedPeriodPayload(month: keyof typeof MONTHS) {
  const { date, expenses, assets, conversions, checking } = MONTHS[month];
  return {
    incomeIntervals: [],
    expenseIntervals: series(date, expenses),
    assetIntervals: series(date, assets),
    liabilityIntervals: [],
    equityIntervals: series(date, { [CONVERSIONS]: conversions }),
    getLedgerBalanceSheet: {
      assetsHierarchyData: {
        ...cashLeaf("Assets", {}),
        balanceChildren: { USD: checking, EUR: "3000.00" },
        children: [
          cashLeaf("Assets:Checking", { USD: checking }),
          cashLeaf("Assets:EurBank", { EUR: "3000.00" }),
        ],
      },
      liabilitiesHierarchyData: cashLeaf("Liabilities", {}),
      equityHierarchyData: cashLeaf("Equity", {}),
    },
    getLedgerAccountDirectives: [],
  };
}
