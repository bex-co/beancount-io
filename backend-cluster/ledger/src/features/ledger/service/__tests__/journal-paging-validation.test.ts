import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import type { DirectiveJson } from "@rustledger/wasm";

// Same scripted-parse harness as the plaintext journal tests: the WASM
// engine cannot boot under jest, but the service's journal read paths run
// for real against scripted directives.
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

import { parseLedgerFiles } from "@/foundation/rustledger";

const txn = (day: number) =>
  ({
    type: "transaction",
    date: `2026-01-${String(day).padStart(2, "0")}`,
    flag: "*",
    narration: `Cafe ${day}`,
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: "1", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-1", currency: "USD" } },
    ],
  }) as DirectiveJson;
const DIRECTIVES = [1, 2, 3, 4, 5].map(txn);

function service() {
  return new LedgerJournalService(
    { getPublicApiClient: jest.fn() } as never,
    {} as never,
  );
}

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
    directives: DIRECTIVES,
    errors: [],
    options: { title: "Books", operating_currencies: ["USD"] },
  });
});

// The OpenAPI contract every journal endpoint publishes (limit an integer
// from 1 to 1000, offset a non-negative integer — the retired Python
// service's FastAPI schema refused the rest with 422), which backend-v2's
// GraphQL twin holds with `journalPage` (w6/007) and plaintextJournal holds
// itself: a negative limit silently dropped the ledger's last entries, a
// fraction truncated, zero answered an empty page beside a nonzero total,
// and a negative offset read from the ledger's end.
describe("getJournal paging validation", () => {
  it.each([
    [{ limit: 0 }, "limit must be an integer from 1 to 1000"],
    [{ limit: -3 }, "limit must be an integer from 1 to 1000"],
    [{ limit: 1001 }, "limit must be an integer from 1 to 1000"],
    [{ limit: 1.5 }, "limit must be an integer from 1 to 1000"],
    [{ offset: -1 }, "offset must be a non-negative integer"],
    [{ offset: 1.5 }, "offset must be a non-negative integer"],
  ])("refuses %p", async (query, message) => {
    await expect(
      service().getJournal({
        ledgerId: "alice/main",
        userId: undefined,
        query,
      }),
    ).rejects.toMatchObject({ category: "BAD_USER_INPUT", message });
  });

  it("still pages a valid window", async () => {
    const result = await service().getJournal({
      ledgerId: "alice/main",
      userId: undefined,
      query: { limit: 2, offset: 2 },
    });
    expect(result.total).toBe(5);
    expect(result.data).toHaveLength(2);
  });
});

describe("getAccountJournal paging validation", () => {
  const accountQuery = (query: { limit?: number; offset?: number }) => ({
    account: "Expenses:Food",
    ...query,
  });

  it.each([
    [{ limit: 0 }, "limit must be an integer from 1 to 1000"],
    [{ limit: -3 }, "limit must be an integer from 1 to 1000"],
    [{ limit: 2000 }, "limit must be an integer from 1 to 1000"],
    [{ limit: 1.5 }, "limit must be an integer from 1 to 1000"],
    [{ offset: -1 }, "offset must be a non-negative integer"],
    [{ offset: 1.5 }, "offset must be a non-negative integer"],
  ])("refuses %p", async (query, message) => {
    await expect(
      service().getAccountJournal({
        ledgerId: "alice/main",
        userId: undefined,
        query: accountQuery(query),
      }),
    ).rejects.toMatchObject({ category: "BAD_USER_INPUT", message });
  });

  it("still pages a valid window", async () => {
    const result = await service().getAccountJournal({
      ledgerId: "alice/main",
      userId: undefined,
      query: accountQuery({ limit: 2, offset: 1 }),
    });
    expect(result.total).toBe(5);
    expect(result.items).toHaveLength(2);
  });
});
