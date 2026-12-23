import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { DirectiveType } from "@/foundation/ledger-api-types";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { BadUserInputError } from "@/shared/errors";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";

/**
 * w31-routine/648. The journal names the window its `time` reads, Fava's
 * `TimeFilter.date_range` (`begin`, and `end` the day after the last day),
 * so a caller that bounds the window further, such as hosted capital gains'
 * `fromDate`/`toDate`, can tell a bound that misses it. The window is the
 * one the entries were filtered by, fiscal years included, on every page.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

const FISCAL_YEAR_END: DirectiveJson = {
  type: "custom",
  date: "2020-01-01",
  custom_type: "fava-option",
  values: [
    { type: "string", value: "fiscal-year-end" },
    { type: "string", value: "06-30" },
  ],
};

const note = (date: string): DirectiveJson =>
  ({
    type: "note",
    date,
    account: "Assets:Cash",
    comment: `note ${date}`,
  }) as DirectiveJson;

const DIRECTIVES = [
  {
    type: "open",
    date: "2026-01-01",
    account: "Assets:Cash",
    currencies: [],
  },
  note("2026-06-30"),
  note("2026-07-01"),
  note("2026-11-30"),
  note("2026-12-01"),
] as DirectiveJson[];

function configure(directives: DirectiveJson[]) {
  (loadCachedFileMapForRepo as jest.Mock).mockResolvedValue({
    files: { "main.bean": "" },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
  });
  (parseLedgerFiles as jest.Mock).mockResolvedValue({
    valid: true,
    directives,
    errors: [],
    options: { title: "Books", operating_currencies: ["USD"] },
  });
}

function journal(query: { time?: string; limit?: number; offset?: number }) {
  return new LedgerJournalService(
    { getPublicApiClient: jest.fn() } as never,
    {} as never,
  ).getJournal({
    ledgerId: "alice/main",
    userId: undefined,
    query: { ...query, directiveTypes: [DirectiveType.Note] },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  configure(DIRECTIVES);
});

describe("the journal's date_range", () => {
  it.each([
    ["a month", "2026-11", { begin: "2026-11-01", end: "2026-12-01" }],
    ["a day", "2026-11-30", { begin: "2026-11-30", end: "2026-12-01" }],
    [
      "a range of days",
      "2026-11-01 - 2026-11-10",
      { begin: "2026-11-01", end: "2026-11-11" },
    ],
    ["a quarter", "2026-Q4", { begin: "2026-10-01", end: "2027-01-01" }],
    ["the last year", "9999", { begin: "9999-01-01", end: "9999-12-31" }],
  ])(
    "names %s's first day and the day after its last",
    async (_, time, range) => {
      expect((await journal({ time })).date_range).toEqual(range);
    },
  );

  it("is the window the entries were filtered by", async () => {
    const result = await journal({ time: "2026-11", limit: 1000 });
    expect(result.data.map((row) => row.date)).toEqual(["2026-11-30"]);
  });

  it("reads a fiscal year by the ledger's fiscal-year-end", async () => {
    configure([FISCAL_YEAR_END, ...DIRECTIVES]);
    const result = await journal({ time: "FY2027", limit: 1000 });
    expect(result.date_range).toEqual({
      begin: "2026-07-01",
      end: "2027-07-01",
    });
    expect(result.data.map((row) => row.date)).toEqual([
      "2026-12-01",
      "2026-11-30",
      "2026-07-01",
    ]);
  });

  it("is on every page, an empty one included", async () => {
    const page = await journal({ time: "2026-11", offset: 50 });
    expect(page.data).toEqual([]);
    expect(page.date_range).toEqual({ begin: "2026-11-01", end: "2026-12-01" });
  });

  it.each([
    ["no time", undefined],
    ["an empty time", ""],
  ])("is null for %s", async (_, time) => {
    expect((await journal({ time })).date_range).toBeNull();
  });

  it("is never stated for a time it cannot read", async () => {
    await expect(journal({ time: "2026-13" })).rejects.toBeInstanceOf(
      BadUserInputError,
    );
  });
});
