import { parseLedgerFiles } from "@/foundation/rustledger";
import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { LedgerDataService } from "../ledger-data-service";
import { LedgerFinanceService } from "../ledger-finance-service";

/**
 * w31-routine/788: 10,000 USD of cash and fund shares read 8,000 in the
 * overview until the fund's first price, then 10,200, with nothing that dated
 * the price: the 2,200 read as a gain in April. Every balance series names
 * the days now. The figures stay as they were, and as `bea` and Fava read
 * them: shares no price values yet are neither at cost nor at a later quote.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

type Posting = Extract<DirectiveJson, { type: "transaction" }>["postings"][0];
const units = (account: string, number: string, currency = "USD"): Posting => ({
  account,
  units: { number, currency },
});
const txn = (date: string, postings: Posting[]): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "synthetic",
  tags: [],
  links: [],
  postings,
});

const FUND: DirectiveJson[] = [
  txn("2026-01-02", [
    units("Assets:Bank", "10000"),
    units("Equity:Opening", "-10000"),
  ]),
  txn("2026-01-10", [
    {
      ...units("Assets:Broker", "20", "VT"),
      cost: { number: { kind: "per_unit", value: "100" }, currency: "USD" },
    },
    units("Assets:Bank", "-2000"),
  ]),
  {
    type: "price",
    date: "2026-04-30",
    currency: "VT",
    amount: { number: "110", currency: "USD" },
  },
];

const params = {
  ledgerId: "synthetic/fund",
  userId: "synthetic-user",
  time: "2026-01 - 2026-05",
  interval: "month",
};
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };
const finance = () => new LedgerFinanceService(factory as never, {} as never);
const data = () => new LedgerDataService(factory as never, {} as never);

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
    directives: FUND,
    directiveCount: FUND.length,
  });
});

const before = (date: string, balance: Record<string, string>) => ({
  date,
  balance,
  missing_price_dates: [
    { from: "VT", to: "USD", date, first_price_date: "2026-04-30" },
  ],
});
const rows = (held: Record<string, string>, valued: string) => [
  before("2026-01-31", held),
  before("2026-02-28", held),
  before("2026-03-31", held),
  { date: "2026-04-30", balance: { USD: valued } },
  { date: "2026-05-31", balance: { USD: valued } },
];

describe("a fund first quoted months after it was bought (w31-routine/788)", () => {
  it.each([undefined, "USD"])(
    "is dated at each point before the quote under conversion=%s",
    async (conversion) => {
      const worth = rows({ USD: "8000", VT: "20" }, "10200");
      const overview = await finance().getOverview({ ...params, conversion });
      expect(overview.net_worth_data).toEqual(worth);
      expect(overview.assets_data).toEqual(worth);
      expect(overview.liabilities_data).toEqual(
        worth.map(({ date }) => ({ date, balance: {} })),
      );

      const sheet = await finance().getBalanceSheet({ ...params, conversion });
      expect(sheet.net_worth_data).toEqual(worth);

      const account = await data().getAccountReport({
        ...params,
        conversion,
        accountName: "Assets:Broker",
      });
      expect(account.account_balance_data).toEqual(rows({ VT: "20" }, "2200"));
    },
  );

  it("dates nothing at market value, which reads it at cost until then", async () => {
    const overview = await finance().getOverview({
      ...params,
      conversion: "at_value",
    });
    expect(overview.net_worth_data).toEqual(
      ["10000", "10000", "10000", "10200", "10200"].map((USD, index) => ({
        date: rows({}, "")[index].date,
        balance: { USD },
      })),
    );
  });

  it("names no day in a period that starts at the first price", async () => {
    const overview = await finance().getOverview({
      ...params,
      time: "2026-04 - 2026-05",
    });
    expect(overview.net_worth_data).toEqual(rows({}, "10200").slice(3));
  });
});
