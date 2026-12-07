import type { DirectiveJson } from "@rustledger/wasm";
import type { SerializableTreeNodePublic } from "@/foundation/ledger-api-types";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerFinanceService } from "../ledger-finance-service";
import { LedgerJournalService } from "../ledger-journal-service";

/**
 * w31-routine/186: a `time` filter runs Beancount's period clamp, which books earlier
 * income and expenses on `<name_equity>:<account_previous_earnings>`, each
 * balance account's earlier activity on `<name_equity>:<account_previous_balances>`,
 * and prices the conversion legs in `conversion_currency`. The service used
 * Beancount's default names whatever the ledger set.
 *
 * The expectations are stock beancount 3.2.3's for the same ledger text:
 * `summarize.clamp_opt(entries, 2026-08-01, 2026-09-01, options_map)` and then
 * `realization.realize`. With the three options set, stock answers
 *
 *   Equity:Opening-Balances    -13200.00 USD   (the ledger's own posting)
 *   Equity:QA-Opening          empty           (the summarized legs net out)
 *   Equity:QA-Retained          -2004.11 USD
 *   Equity:Conversions:Current   110.00 USD, -100.00 EUR, each leg @ 0 ZERO
 *
 * and without them `Equity:Earnings:Previous` holds the -2004.11 USD.
 */

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];
type Tree = SerializableTreeNodePublic;
const params = { ledgerId: "synthetic/books", userId: "synthetic-user" };
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };
const loadMock = jest.mocked(loadCachedFileMapForRepo);
const parseMock = jest.mocked(parseLedgerFiles);

const OPTIONS = [
  'option "account_previous_balances" "QA-Opening"',
  'option "account_previous_earnings" "QA-Retained"',
  'option "conversion_currency" "ZERO"',
];

function posting(
  account: string,
  number: string,
  currency = "USD",
  price?: Posting["price"],
): Posting {
  return { account, units: { number, currency }, ...(price && { price }) };
}

function transaction(
  date: string,
  narration: string,
  postings: Posting[],
): Transaction {
  return {
    type: "transaction",
    date,
    flag: "*",
    narration,
    tags: [],
    links: [],
    postings,
  };
}

/** The ledger the note reproduced on, with an in-window currency exchange. */
function configure(options: string[]) {
  const source = ['option "operating_currency" "USD"', ...options, ""].join(
    "\n",
  );
  const opens: DirectiveJson[] = [
    ["Assets:Bank", "USD"],
    ["Assets:Euro", "EUR"],
    ["Liabilities:Card", "USD"],
    ["Equity:Opening-Balances", "USD"],
    ["Income:Salary", "USD"],
    ["Expenses:Food", "USD"],
  ].map(([account, currency]) => ({
    type: "open",
    date: "2026-01-01",
    account,
    currencies: [currency],
  }));
  const directives: DirectiveJson[] = [
    ...opens,
    transaction("2026-01-01", "Opening balance", [
      posting("Assets:Bank", "13200.00"),
      posting("Equity:Opening-Balances", "-13200.00"),
    ]),
    transaction("2026-03-15", "Salary", [
      posting("Assets:Bank", "5000.00"),
      posting("Income:Salary", "-5000.00"),
    ]),
    transaction("2026-05-20", "Groceries", [
      posting("Expenses:Food", "2995.89"),
      posting("Liabilities:Card", "-2995.89"),
    ]),
    transaction("2026-08-02", "Exchange", [
      posting("Assets:Euro", "100.00", "EUR", {
        number: "1.10",
        currency: "USD",
      }),
      posting("Assets:Bank", "-110.00"),
    ]),
    transaction("2026-08-10", "Salary", [
      posting("Assets:Bank", "3000.00"),
      posting("Income:Salary", "-3000.00"),
    ]),
    transaction("2026-08-12", "Groceries", [
      posting("Expenses:Food", "1095.60"),
      posting("Assets:Bank", "-1095.60"),
    ]),
  ];
  loadMock.mockResolvedValue({
    files: { "main.bean": source },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  parseMock.mockResolvedValue({
    valid: true,
    errors: [],
    options: { operating_currencies: ["USD"], title: null },
    directives,
    directiveCount: directives.length,
  });
}

/** Each account in the tree with its own units balance. */
function balances(node: Tree, into: Record<string, Record<string, string>> = {}) {
  if (Object.keys(node.balance).length > 0) into[node.account] = node.balance;
  for (const child of node.children) balances(child, into);
  return into;
}

function accounts(node: Tree, into: string[] = []): string[] {
  into.push(node.account);
  for (const child of node.children) accounts(child, into);
  return into;
}

const finance = () => new LedgerFinanceService(factory as never, {} as never);
const journal = () => new LedgerJournalService(factory as never, {} as never);
const august = { ...params, time: "2026-08", conversion: "units" };

beforeEach(() => {
  jest.clearAllMocks();
});

describe("the period clamp follows the ledger's previous-account options", () => {
  it("books earlier earnings on account_previous_earnings in the trial balance", async () => {
    configure(OPTIONS);
    const report = await finance().getTrialBalance(august);
    expect(balances(report.equity_hierarchy_data)).toEqual({
      "Equity:Conversions:Current": { EUR: "-100.00", USD: "110.00" },
      "Equity:Opening-Balances": { USD: "-13200.00" },
      "Equity:QA-Retained": { USD: "-2004.11" },
    });
    expect(accounts(report.equity_hierarchy_data)).not.toContain(
      "Equity:Earnings:Previous",
    );
  });

  it("lists the same equity in the balance sheet", async () => {
    configure(OPTIONS);
    const report = await finance().getBalanceSheet(august);
    const equity = balances(report.equity_hierarchy_data);
    expect(equity["Equity:QA-Retained"]).toEqual({ USD: "-2004.11" });
    expect(equity["Equity:Opening-Balances"]).toEqual({ USD: "-13200.00" });
    expect(equity["Equity:QA-Opening"]).toBeUndefined();
    expect(accounts(report.equity_hierarchy_data)).not.toContain(
      "Equity:Earnings:Previous",
    );
  });

  it("books the opening summaries on account_previous_balances and prices conversions in conversion_currency", async () => {
    configure(OPTIONS);
    const register = await journal().getAccountJournal({
      ...params,
      query: {
        account: "Equity",
        time: "2026-08",
        conversion: "units",
        limit: 100,
      },
    });
    const postings = register.items.flatMap(
      ({ entry }) =>
        (entry as { postings?: Array<Record<string, unknown>> }).postings ??
        [],
    );
    const summarized = postings.filter(
      (p) => p.account === "Equity:QA-Opening",
    );
    expect(summarized).toHaveLength(4);
    expect(postings.map((p) => p.account)).not.toContain(
      "Equity:Earnings:Previous",
    );
    const conversions = postings.filter(
      (p) => p.account === "Equity:Conversions:Current",
    );
    expect(conversions).toHaveLength(2);
    for (const leg of conversions) {
      expect(JSON.stringify(leg)).toContain("ZERO");
      expect(JSON.stringify(leg)).not.toContain("NOTHING");
    }
  });

  it("keeps Beancount's default names for a ledger that sets none", async () => {
    configure([]);
    const report = await finance().getTrialBalance(august);
    expect(balances(report.equity_hierarchy_data)).toEqual({
      "Equity:Conversions:Current": { EUR: "-100.00", USD: "110.00" },
      "Equity:Earnings:Previous": { USD: "-2004.11" },
      "Equity:Opening-Balances": { USD: "-13200.00" },
    });
  });
});
