import type { DirectiveJson } from "@rustledger/wasm";
import type { SerializableTreeNodePublic } from "@/foundation/ledger-api-types";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerDataService } from "../ledger-data-service";
import { LedgerFinanceService } from "../ledger-finance-service";

/**
 * w23-routine/480: the balance series stopped at the server's today (UTC) even
 * when the caller named another last day. At 04:44 UTC on December 24, a
 * phone in Shanghai or Tokyo sending `2026-12-01 - 2026-12-25` read a point
 * dated December 25 without that day's entries, beside an account tree that
 * held them. A period with no named last day still reads through today
 * (w21/1014).
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

const params = { ledgerId: "synthetic/days", userId: "synthetic-user" };
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };
const finance = () => new LedgerFinanceService(factory as never, {} as never);
const data = () => new LedgerDataService(factory as never, {} as never);

const move = (
  date: string,
  amount: string,
  from: string,
  to: string,
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "synthetic",
  tags: [],
  links: [],
  postings: [
    { account: to, units: { number: amount, currency: "USD" } },
    { account: from, units: { number: `-${amount}`, currency: "USD" } },
  ],
});
const DIRECTIVES: DirectiveJson[] = [
  ...["Assets:Cash", "Equity:Opening", "Expenses:Rent"].map(
    (account): DirectiveJson => ({
      type: "open",
      date: "2026-01-01",
      account,
      currencies: [],
    }),
  ),
  move("2026-11-02", "10000", "Equity:Opening", "Assets:Cash"),
  move("2026-12-24", "100", "Assets:Cash", "Expenses:Rent"),
  move("2026-12-25", "700", "Assets:Cash", "Expenses:Rent"),
  move("2026-12-31", "5000", "Assets:Cash", "Expenses:Rent"),
];

const last = (rows: Array<{ date: string; balance: Record<string, string> }>) =>
  rows.at(-1);
const held = (tree: SerializableTreeNodePublic) => tree.balance_children;

beforeEach(() => {
  // Noon, so the process's local date is December 24 in most time zones.
  jest.useFakeTimers({
    now: new Date("2026-12-24T12:00:00Z"),
    doNotFake: ["nextTick", "queueMicrotask", "setImmediate", "setTimeout"],
  });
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
    directives: DIRECTIVES,
    directiveCount: DIRECTIVES.length,
  });
});
afterEach(() => jest.useRealTimers());

describe("a balance series whose window names its last day", () => {
  it.each([
    ["2026-12-01 - 2026-12-23", "2026-12-23", "10000"],
    ["2026-12-01 - 2026-12-24", "2026-12-24", "9900"],
    ["2026-12-01 - 2026-12-25", "2026-12-25", "9200"],
    // The last day of the month spans the same days as `2026-12`.
    ["2026-12-01 - 2026-12-31", "2026-12-31", "4200"],
    ["2026 - 2026-12-25", "2026-12-25", "9200"],
    ["2026-12-25", "2026-12-25", "9200"],
  ])("reads %s through that day, as its trees do", async (time, date, usd) => {
    const point = { date, balance: { USD: usd } };
    const sheet = await finance().getBalanceSheet({ ...params, time });
    expect(last(sheet.net_worth_data)).toEqual(point);
    expect(last(sheet.assets_data)).toEqual(point);
    expect(held(sheet.assets_hierarchy_data)).toEqual({ USD: usd });

    const overview = await finance().getOverview({ ...params, time });
    expect(last(overview.net_worth_data)).toEqual(point);

    const report = await data().getAccountReport({
      ...params,
      time,
      accountName: "Assets:Cash",
    });
    expect(last(report.account_balance_data)).toEqual(point);
  });
});

describe("a balance series over a period that holds today", () => {
  it.each([
    ["no time", undefined, undefined, "2026-12-31"],
    ["the month", "2026-12", undefined, "2026-12-31"],
    ["the server's month", "month", undefined, "2026-12-31"],
    ["the year", "2026", undefined, "2026-12-31"],
    // The period ends inside the interval, but names no day.
    ["the ISO week", "2026-W52", undefined, "2026-12-27"],
    ["the month by year", "2026-12", "year", "2026-12-31"],
  ])("still stops at today for %s", async (_name, time, interval, date) => {
    const sheet = await finance().getBalanceSheet({
      ...params,
      time,
      interval,
    });
    expect(last(sheet.net_worth_data)).toEqual({
      date,
      balance: { USD: "9900" },
    });
  });

  it("stops at today in a month before the one the named day is in", async () => {
    const sheet = await finance().getBalanceSheet({
      ...params,
      time: "2026-12-01 - 2027-01-15",
    });
    expect(sheet.net_worth_data).toEqual([
      { date: "2026-12-31", balance: { USD: "9900" } },
      { date: "2027-01-15", balance: { USD: "4200" } },
    ]);
  });
});
