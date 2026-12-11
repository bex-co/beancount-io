import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerJournalService } from "../ledger-journal-service";

/**
 * w31-routine/483: the register backend-v2 serves on MCP, REST and GraphQL
 * reads this account journal, which is Fava's, and missed two rules `bea
 * report register` follows. A time window's opening summaries counted their
 * plugs, so an equity register ran through amounts the account never held,
 * and the last row was valued on its own date, short of the trial balance
 * once a quote moved. `register` reads the account as `bea` does; without it
 * the journal stays Fava's.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

type Posting = Extract<DirectiveJson, { type: "transaction" }>["postings"][0];
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2024-01-01",
  account,
  currencies: [],
});
const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const txn = (
  date: string,
  narration: string,
  postings: Posting[],
  flag = "*",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag,
  narration,
  tags: [],
  links: [],
  postings,
});

/** The w1/279 ledger `bea`'s regression reads. */
const W279: DirectiveJson[] = [
  ...[
    "Assets:Bank:Checking",
    "Liabilities:Card",
    "Income:Salary",
    "Expenses:Food",
    "Expenses:Rent",
    "Equity:Opening-Balances",
  ].map(open),
  txn("2024-01-01", "Opening", [
    usd("Assets:Bank:Checking", "1000.00"),
    usd("Equity:Opening-Balances", "-1000.00"),
  ]),
  txn("2024-01-15", "Salary Jan", [
    usd("Assets:Bank:Checking", "3000.00"),
    usd("Income:Salary", "-3000.00"),
  ]),
  txn("2024-01-20", "Lunch", [
    usd("Expenses:Food", "12.50"),
    usd("Liabilities:Card", "-12.50"),
  ]),
  txn("2024-02-01", "Rent Feb", [
    usd("Expenses:Rent", "1500.00"),
    usd("Assets:Bank:Checking", "-1500.00"),
  ]),
  txn("2024-02-15", "Salary Feb", [
    usd("Assets:Bank:Checking", "3000.00"),
    usd("Income:Salary", "-3000.00"),
  ]),
  txn("2024-03-01", "Rent Mar", [
    usd("Expenses:Rent", "1500.00"),
    usd("Assets:Bank:Checking", "-1500.00"),
  ]),
];

const quote = (date: string, number: string): DirectiveJson => ({
  type: "price",
  date,
  currency: "QA",
  amount: { number, currency: "USD" },
});

/** The note's part 1: bought at 10.00 USD, quoted 15.00 USD later. */
const QUOTED: DirectiveJson[] = [
  open("Assets:Broker"),
  open("Assets:Cash"),
  quote("2026-11-02", "10.00"),
  txn("2026-11-03", "buy", [
    {
      account: "Assets:Broker",
      units: { number: "10", currency: "QA" },
      cost: {
        number: { kind: "per_unit", value: "10.00" },
        currency: "USD",
        date: "2026-11-03",
      },
    } as Posting,
    usd("Assets:Cash", "-100.00"),
  ]),
  quote("2026-11-20", "15.00"),
];

function configure(directives: DirectiveJson[]) {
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
    directives,
    directiveCount: directives.length,
  });
}

async function journal(
  account: string,
  query: { time?: string; conversion?: string; register?: boolean },
) {
  const result = await new LedgerJournalService(
    factory as never,
    {} as never,
  ).getAccountJournal({
    ledgerId: "synthetic/register",
    userId: "synthetic-user",
    query: {
      account,
      with_children: true,
      directiveTypes: ["Transaction", "Balance"] as never,
      limit: 1000,
      ...query,
    },
  });
  const rows = [...result.items].reverse().map(({ entry, change, balance }) => {
    const postings = (entry as { postings?: { account: string }[] }).postings;
    return {
      narration: entry.narration,
      legs: postings?.map((posting) => posting.account),
      change,
      balance,
    };
  });
  return { rows, closing: result.closing, hasClosing: "closing" in result };
}

beforeEach(() => jest.clearAllMocks());

describe("a register's opening summaries count their own legs (w31-routine/483)", () => {
  it("lists the opening-balances account's own opening alone", async () => {
    configure(W279);

    const { rows } = await journal("Equity:Opening-Balances", {
      time: "2024-03",
      conversion: "USD",
      register: true,
    });

    expect(rows).toEqual([
      {
        narration:
          "Opening balance for 'Equity:Opening-Balances' (Summarization)",
        legs: ["Equity:Opening-Balances"],
        change: { USD: "-1000.00" },
        balance: { USD: "-1000.00" },
      },
    ]);
  });

  it("lists an equity register's own openings as `bea` does", async () => {
    configure(W279);

    const { rows } = await journal("Equity", {
      time: "2024-03",
      conversion: "USD",
      register: true,
    });

    expect(rows.map(({ legs, balance }) => ({ legs, balance }))).toEqual([
      { legs: ["Equity:Earnings:Previous"], balance: { USD: "-4487.50" } },
      { legs: ["Equity:Opening-Balances"], balance: { USD: "-5487.50" } },
    ]);
  });

  it("keeps an asset register's opening and period rows", async () => {
    configure(W279);

    const { rows } = await journal("Assets:Bank:Checking", {
      time: "2024-02",
      register: true,
    });

    expect(rows.map(({ balance }) => balance)).toEqual([
      { USD: "4000.00" },
      { USD: "2500.00" },
      { USD: "5500.00" },
    ]);
  });

  it("leaves the account journal Fava's, plugs and all", async () => {
    configure(W279);

    const { rows, hasClosing } = await journal("Equity:Opening-Balances", {
      time: "2024-03",
      conversion: "USD",
    });

    // Fava 1.31's `account_journal` on the same text and window.
    expect(rows.map(({ balance }) => balance)).toEqual([
      { USD: "-5500.00" },
      { USD: "-1012.50" },
      { USD: "-1012.50" },
      { USD: "-1000.00" },
    ]);
    expect(hasClosing).toBe(false);
  });

  it("keeps every leg of an S transaction the ledger writes itself", async () => {
    configure([
      ...W279,
      txn(
        "2024-03-05",
        "written summary",
        [
          usd("Equity:Opening-Balances", "-5.00"),
          usd("Assets:Bank:Checking", "5.00"),
          usd("Equity:Opening-Balances", "-1.00"),
          usd("Assets:Bank:Checking", "1.00"),
        ],
        "S",
      ),
    ]);

    const { rows } = await journal("Equity:Opening-Balances", {
      time: "2024-03",
      register: true,
    });

    expect(rows.at(-1)).toMatchObject({
      narration: "written summary",
      change: { USD: "-6.00" },
      balance: { USD: "-1006.00" },
    });
  });
});

describe("a register closes at the as-of valuation (w31-routine/483)", () => {
  it.each(["USD", "at_value"])(
    "carries the trial balance's 150.00 USD under %s",
    async (conversion) => {
      configure(QUOTED);

      const { rows, closing } = await journal("Assets:Broker", {
        conversion,
        register: true,
      });

      expect(rows.at(-1)!.balance).toEqual({ USD: "100.00" });
      expect(closing).toEqual({
        date: "2026-11-20",
        balance: { USD: "150.00" },
      });
    },
  );

  it("dates it a window's last day", async () => {
    configure(QUOTED);

    const { closing } = await journal("Assets:Broker", {
      time: "2026-11",
      conversion: "USD",
      register: true,
    });

    expect(closing).toEqual({
      date: "2026-11-30",
      balance: { USD: "150.00" },
    });
  });

  it("dates it the ledger's last dated entry, a balance assertion included", async () => {
    configure([
      ...QUOTED,
      {
        type: "balance",
        date: "2026-12-01",
        account: "Assets:Cash",
        amount: { number: "-100.00", currency: "USD" },
      } as DirectiveJson,
      { ...open("Assets:Later"), date: "2026-12-31" },
    ]);

    const { closing } = await journal("Assets:Broker", {
      conversion: "USD",
      register: true,
    });

    expect(closing).toEqual({
      date: "2026-12-01",
      balance: { USD: "150.00" },
    });
  });

  it("has none before the quote moves", async () => {
    configure(QUOTED);

    const { closing } = await journal("Assets:Broker", {
      time: "2026-11-01 - 2026-11-10",
      conversion: "USD",
      register: true,
    });

    expect(closing).toBeNull();
  });

  it.each(["units", "at_cost"])("has none under %s", async (conversion) => {
    configure(QUOTED);

    const { closing } = await journal("Assets:Broker", {
      conversion,
      register: true,
    });

    expect(closing).toBeNull();
  });

  it("has none for a flow", async () => {
    configure([
      open("Expenses:Fees"),
      ...QUOTED,
      txn("2026-11-04", "fee", [
        {
          account: "Expenses:Fees",
          units: { number: "1", currency: "QA" },
        } as Posting,
        {
          account: "Assets:Cash",
          units: { number: "-1", currency: "QA" },
        } as Posting,
      ]),
    ]);

    const { rows, closing } = await journal("Expenses", {
      conversion: "USD",
      register: true,
    });

    expect(rows.at(-1)!.balance).toEqual({ USD: "10.00" });
    expect(closing).toBeNull();
  });
});
