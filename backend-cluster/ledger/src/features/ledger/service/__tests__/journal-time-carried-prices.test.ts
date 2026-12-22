import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { DirectiveType } from "@/foundation/ledger-api-types";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";

/**
 * w31-routine/629. A `time` window's clamp carries the last price of each
 * pair from before the window, to value the window's balances. The journal
 * listed those prices as rows, dated outside the window and counted in
 * `total`; Fava's journal lists no price. The listing now keeps the window's
 * own prices, and the counts, which read the clamped report stream, still
 * see the carried one.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

const price = (date: string, number: string): DirectiveJson =>
  ({
    type: "price",
    date,
    currency: "VTI",
    amount: { number, currency: "USD" },
  }) as DirectiveJson;

const DIRECTIVES = [
  {
    type: "open",
    date: "2026-01-01",
    account: "Assets:Brokerage",
    currencies: [],
  },
  { type: "commodity", date: "2026-01-01", currency: "VTI" },
  price("2026-05-29", "250.00"),
  price("2026-06-05", "252.00"),
] as DirectiveJson[];

beforeEach(() => {
  jest.clearAllMocks();
  (loadCachedFileMapForRepo as jest.Mock).mockResolvedValue({
    files: { "main.bean": "" },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
  });
  (parseLedgerFiles as jest.Mock).mockResolvedValue({
    valid: true,
    directives: DIRECTIVES,
    errors: [],
    options: { title: "Books", operating_currencies: ["USD"] },
  });
});

async function journal(time: string, directiveTypes?: DirectiveType[]) {
  const result = await new LedgerJournalService(
    { getPublicApiClient: jest.fn() } as never,
    {} as never,
  ).getJournal({
    ledgerId: "alice/main",
    userId: undefined,
    query: { time, directiveTypes, limit: 1000 },
  });
  const rows = result.data.map((row) => `${row.directive_type} ${row.date}`);
  return { total: result.total, rows };
}

describe("a time-windowed journal", () => {
  it.each([
    ["a month", "2026-06", ["Price 2026-06-05"]],
    ["a day with no price", "2026-06-15", []],
    ["a window starting on a price's day", "2026-06-05", ["Price 2026-06-05"]],
    ["a year", "2026", ["Price 2026-06-05", "Price 2026-05-29"]],
  ])("lists only the prices dated in %s", async (_, time, expected) => {
    expect(await journal(time, [DirectiveType.Price])).toEqual({
      total: expected.length,
      rows: expected,
    });
  });

  it("keeps the pre-window opens it documents, and no carried price", async () => {
    expect(await journal("2026-06-15")).toEqual({
      total: 1,
      rows: ["Open 2026-01-01"],
    });
  });

  it("leaves the clamp's price in the window's entry counts", async () => {
    const counts = await new LedgerDataService(
      { getPublicApiClient: jest.fn() } as never,
      {} as never,
    ).getEntriesCountPerType({
      ledgerId: "alice/main",
      userId: "user-1",
      time: "2026-06",
    });
    expect(
      Object.fromEntries(
        counts.filter((c) => c.number > 0).map((c) => [c.type, c.number]),
      ),
    ).toEqual({ Open: 1, Price: 2 });
  });
});
