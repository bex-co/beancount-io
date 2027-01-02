import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerFinanceService } from "../ledger-finance-service";

/**
 * w31-routine/813: an overview's series runs on to the last entry, so with
 * February's and March's rent entered on January 2, its last point is March's
 * and was read as net worth now. `as_of` says which day is now, and the point
 * that holds it must be what the ledger holds on that day.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

const params = { ledgerId: "synthetic/ahead", userId: "synthetic-user" };
const TODAY = "2027-01-02";

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
});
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
const opens = ["Assets:Cash", "Equity:Opening", "Expenses:Rent"].map(open);
const opening = (date: string) =>
  move(date, "10000", "Equity:Opening", "Assets:Cash");
const rent = (date: string) =>
  move(date, "1800", "Assets:Cash", "Expenses:Rent");

/** Rent for later this month, and for the two months after it. */
const AHEAD = [
  ...opens,
  opening("2026-11-05"),
  rent("2026-12-01"),
  rent("2027-01-20"),
  rent("2027-02-01"),
  rent("2027-03-01"),
];

function serve(directives: DirectiveJson[]) {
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
  return new LedgerFinanceService(
    { getPublicApiClient: jest.fn().mockResolvedValue({}) } as never,
    {} as never,
  );
}

/** The overview's day and the net worth of the point that holds it. */
async function now(
  directives: DirectiveJson[],
  query: { time?: string; interval?: string } = {},
) {
  const service = serve(directives);
  const { as_of, net_worth_data } = await service.getOverview({
    ...params,
    ...query,
  });
  const point = net_worth_data.find(({ date }) => as_of && date >= as_of);
  return { as_of, usd: point?.balance.USD, service };
}

beforeEach(() => {
  // Noon, so the process's local date is January 2 in most time zones.
  jest.useFakeTimers({
    now: new Date(`${TODAY}T12:00:00Z`),
    doNotFake: ["nextTick", "queueMicrotask", "setImmediate", "setTimeout"],
  });
});
afterEach(() => jest.useRealTimers());

describe("the day an overview's net worth now counts through", () => {
  it.each([
    ["no time", {}, TODAY, "8200"],
    ["by day", { interval: "day" }, TODAY, "8200"],
    ["by week", { interval: "week" }, TODAY, "8200"],
    ["by quarter", { interval: "quarter" }, TODAY, "8200"],
    ["by year", { interval: "year" }, TODAY, "8200"],
    ["the year", { time: "2027" }, TODAY, "8200"],
    ["the month", { time: "2027-01" }, TODAY, "8200"],
    ["up to a later month", { time: "2026 - 2027-03" }, TODAY, "8200"],
    // Over by today: the period's own end.
    ["a past year", { time: "2026" }, "2026-12-31", "8200"],
    ["a past month", { time: "2026-11" }, "2026-11-30", "10000"],
    // Wholly ahead: what the ledger will hold at its end.
    ["a later month", { time: "2027-02" }, "2027-02-28", "4600"],
    [
      "from later this month",
      { time: "2027-01-15 - 2027-02" },
      "2027-02-28",
      "4600",
    ],
    // The caller named the day, in this interval or a later one.
    [
      "through a day",
      { time: "2026-12-01 - 2027-01-25" },
      "2027-01-25",
      "6400",
    ],
    [
      "through a later day",
      { time: "2026-12-01 - 2027-03-15" },
      "2027-03-15",
      "2800",
    ],
    [
      "through a later day, by day",
      { time: "2026-12-01 - 2027-03-15", interval: "day" },
      "2027-03-15",
      "2800",
    ],
    ["today by name", { time: "day" }, TODAY, "8200"],
  ])("is right for %s", async (_name, query, as_of, usd) => {
    const { service, ...read } = await now(AHEAD, query);
    expect(read).toEqual({ as_of, usd });
    // The balance sheet of that one day, which reads no series, agrees.
    const sheet = await service.getBalanceSheet({ ...params, time: as_of });
    expect(sheet.assets_hierarchy_data.balance_children).toEqual({ USD: usd });
  });

  it("is the last interval's end for a ledger that stopped before today", async () => {
    const old = [...opens, opening("2025-11-05"), rent("2025-12-01")];
    expect(await now(old)).toMatchObject({ as_of: "2025-12-31", usd: "8200" });
  });

  it("is the last entry's interval for a ledger that starts after today", async () => {
    const later = [...opens, opening("2027-02-10"), rent("2027-04-01")];
    expect(await now(later)).toMatchObject({
      as_of: "2027-04-30",
      usd: "8200",
    });
  });

  it("is null without an interval", async () => {
    expect(await now(opens)).toMatchObject({ as_of: null, usd: undefined });
  });
});
