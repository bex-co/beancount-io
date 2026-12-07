import type { DirectiveJson } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerDataService } from "../ledger-data-service";
import { LedgerFinanceService } from "../ledger-finance-service";
import { LedgerJournalService } from "../ledger-journal-service";

/**
 * w31-routine/281: every hosted read with an `account` argument filters through
 * `directive-filter.ts`, so an `account` value Python's `re` cannot compile
 * (`*Food*`, a shell-glob habit) is the caller's 400 on each of them, as
 * `bea report` refuses it. Compared as plain text, it answered zero totals and
 * no rows.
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
const LEDGER: DirectiveJson[] = [
  ...["Assets:Cash", "Expenses:Food:Groceries"].map(open),
  {
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    narration: "groceries",
    tags: [],
    links: [],
    postings: [
      {
        account: "Expenses:Food:Groceries",
        units: { number: "12", currency: "USD" },
      },
      { account: "Assets:Cash", units: { number: "-12", currency: "USD" } },
    ],
  },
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
const data = () => new LedgerDataService(factory as never, {} as never);
const journal = () => new LedgerJournalService(factory as never, {} as never);

const READS: [string, (account: string) => Promise<unknown>][] = [
  [
    "income statement",
    (account) => finance().getIncomeStatement({ ...base, account }),
  ],
  [
    "balance sheet",
    (account) => finance().getBalanceSheet({ ...base, account }),
  ],
  [
    "trial balance",
    (account) => finance().getTrialBalance({ ...base, account }),
  ],
  ["overview", (account) => finance().getOverview({ ...base, account })],
  [
    "entries count",
    (account) => data().getEntriesCountPerType({ ...base, account }),
  ],
  [
    "postings per account",
    (account) => data().getPostingsPerAccount({ ...base, account }),
  ],
  ["events", (account) => data().getEvents({ ...base, account })],
  [
    "journal",
    (account) => journal().getJournal({ ...base, query: { account } }),
  ],
  [
    "plaintext journal",
    (account) => journal().plaintextJournal({ ...base, query: { account } }),
  ],
  [
    "account journal's filter_account",
    (account) =>
      journal().getAccountJournal({
        ...base,
        query: { account: "Assets:Cash", filter_account: account },
      }),
  ],
];

describe("an account pattern Python's re cannot compile", () => {
  it.each(READS)("is refused by the %s", async (_name, read) => {
    await expect(read("*Food*")).rejects.toThrow(BadUserInputError);
    await expect(read("*Food*")).rejects.toThrow(
      "Invalid account filter '*Food*': nothing to repeat. Pass a parent account such as Expenses:Food, or a regular expression such as 'Expenses:(Food|Rent)' or '.*Food.*'.",
    );
  });

  it.each(READS)(
    "leaves a pattern that compiles to the %s",
    async (_name, read) => {
      await expect(read(".*Food.*")).resolves.toBeDefined();
    },
  );

  it("still totals the Food accounts for a pattern that compiles", async () => {
    const statement = await finance().getIncomeStatement({
      ...base,
      account: ".*Food.*",
    });
    expect(JSON.stringify(statement)).toContain("Expenses:Food:Groceries");
  });
});
