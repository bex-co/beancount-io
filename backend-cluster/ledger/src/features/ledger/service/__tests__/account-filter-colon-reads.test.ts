import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerFinanceService } from "../ledger-finance-service";
import { LedgerJournalService } from "../ledger-journal-service";

/**
 * w31-routine/481: `account=Assets:Bank:` emptied the trial balance, both
 * statements and the journal on REST, GraphQL and MCP, which all read through
 * these services, where Fava 1.31 and `bea report -a Assets:Bank:` select
 * Assets:Bank's sub-accounts. On a ledger that posts to no Assets:Bank of its
 * own, the trailing colon now answers what the parent's name answers.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };
const base = { ledgerId: "synthetic/books", userId: "synthetic-user" };

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
});
const move = (date: string, to: string, from: string, number: string) =>
  ({
    type: "transaction",
    date,
    flag: "*",
    narration: `${from} to ${to}`,
    tags: [],
    links: [],
    postings: [
      { account: to, units: { number, currency: "USD" } },
      { account: from, units: { number: `-${number}`, currency: "USD" } },
    ],
  }) as DirectiveJson;
const LEDGER: DirectiveJson[] = [
  ...[
    "Assets:Bank:Checking",
    "Assets:Bank:Savings",
    "Assets:Cash",
    "Equity:Opening-Balances",
    "Expenses:Food",
  ].map(open),
  move("2026-01-02", "Assets:Bank:Checking", "Equity:Opening-Balances", "1000"),
  move("2026-01-03", "Assets:Bank:Savings", "Equity:Opening-Balances", "500"),
  move("2026-01-04", "Assets:Cash", "Equity:Opening-Balances", "20"),
  move("2026-01-05", "Expenses:Food", "Assets:Bank:Checking", "9"),
];

beforeEach(() => {
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": 'option "operating_currency" "USD"\n' },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  jest.mocked(parseLedgerFiles).mockResolvedValue({
    valid: true,
    errors: [],
    options: { operating_currencies: ["USD"], title: null },
    directives: LEDGER,
    directiveCount: LEDGER.length,
  } as never);
});

const finance = () => new LedgerFinanceService(factory as never, {} as never);
const journal = () => new LedgerJournalService(factory as never, {} as never);

/** Each read, and an account its answer under `Assets:Bank` names. */
const READS: [string, (account: string) => Promise<unknown>, string][] = [
  [
    "trial balance",
    (account) =>
      finance().getTrialBalance({ ...base, account, conversion: "units" }),
    "Assets:Bank:Savings",
  ],
  [
    "balance sheet",
    (account) => finance().getBalanceSheet({ ...base, account }),
    "Assets:Bank:Savings",
  ],
  [
    "income statement",
    (account) => finance().getIncomeStatement({ ...base, account }),
    "Expenses:Food",
  ],
  [
    "journal",
    (account) =>
      journal().getJournal({ ...base, query: { account, limit: 100 } }),
    "Assets:Bank:Savings",
  ],
];

describe("an account filter that ends with a colon", () => {
  it.each(READS)(
    "answers the %s as the parent's name does",
    async (_name, read, named) => {
      const parent = JSON.stringify(await read("Assets:Bank"));
      expect(parent).toContain(named);
      expect(JSON.stringify(await read("Assets:Bank:"))).toBe(parent);
    },
  );

  it("selects every entry that touches a sub-account in the journal", async () => {
    const page = await journal().getJournal({
      ...base,
      query: { account: "Assets:Bank:", limit: 100 },
    });
    // Two opens and three transactions.
    expect(page.total).toBe(5);
  });

  it("selects one sub-account for a leading colon", async () => {
    const tree = JSON.stringify(
      await finance().getTrialBalance({
        ...base,
        account: ":Checking",
        conversion: "units",
      }),
    );
    expect(tree).toContain("Assets:Bank:Checking");
    expect(tree).not.toContain("Assets:Bank:Savings");
  });
});
