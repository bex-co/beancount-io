import { FavaApiError } from "@/foundation/fava";
import { bankPostingsInLedger, importIdsInLedger } from "../booked-entries";

/**
 * w31-routine/781: a ledger that answers no query is asked by its journal. That the
 * shipped engine lists the same there is checked by `yarn verify:rustledger` in the
 * ledger package.
 */
const queryShellPost = jest.fn();
const getJournal = jest.fn();
const ledger = {
  client: { shell: { queryShellPost }, journal: { getJournal } } as never,
  owner: "alice",
  repo: "main",
};
const UNREADABLE = new FavaApiError("BQL cannot read this ledger", 400);
const TIMED_OUT = new FavaApiError("timed out", 504, undefined, true);

const posting = (account: string, number: string, currency = "USD") => ({
  account,
  units: { number, currency },
});
const listed = (...items: object[]) => ({
  data: { success: true, data: { items, total: items.length } },
});
const askPostings = (...accounts: string[]) =>
  bankPostingsInLedger(ledger, accounts, "2026-12-14", "2026-12-26");

beforeEach(() => {
  queryShellPost.mockReset().mockRejectedValue(UNREADABLE);
  getJournal.mockReset();
});

it("reads the postings of each account, and of none under it, from the journal", async () => {
  getJournal.mockImplementation(async (_owner, _repo, { account }) =>
    account === "Assets:Bank"
      ? listed(
          {
            entry_hash: "two-legs",
            date: "2026-12-20",
            payee: null,
            narration: "Split",
            meta: { "import-id": "plaid:out", "import-id-2": "plaid:in" },
            postings: [
              posting("Assets:Bank", "-5.00"),
              posting("Assets:Bank:Savings", "5.00"),
              // What the ledger service gives for an amount that it cannot fill in.
              posting("Assets:Bank", "", ""),
            ],
          },
          {
            entry_hash: "child",
            date: "2026-12-20",
            postings: [posting("Assets:Bank:Savings", "1.00")],
          },
        )
      : listed(),
  );

  expect(await askPostings("Assets:Bank", "Assets:Cash")).toEqual([
    {
      entryId: "two-legs",
      date: "2026-12-20",
      payee: null,
      narration: "Split",
      account: "Assets:Bank",
      number: "-5.00",
      currency: "USD",
      importIds: ["plaid:out", "plaid:in"],
    },
  ]);
  expect(getJournal.mock.calls.map(([, , query]) => query)).toEqual(
    ["Assets:Bank", "Assets:Cash"].map((account) => ({
      account,
      time: "2026-12-14 - 2026-12-26",
      directive_types: ["Transaction"],
      limit: 1000,
      offset: 0,
    })),
  );
});

it("reads the import ids of every page", async () => {
  getJournal.mockImplementation(async (_owner, _repo, { offset }) => ({
    data: {
      success: true,
      data: {
        items: [{ meta: { "import-id": `plaid:at-${offset}` } }],
        total: 1001,
      },
    },
  }));
  expect(await importIdsInLedger(ledger, ["a"])).toEqual(
    new Set(["plaid:at-0", "plaid:at-1000"]),
  );
  const imported = {
    filter: 'import-id:"^plaid:"',
    directive_types: ["Transaction"],
    limit: 1000,
  };
  expect(getJournal.mock.calls.map(([, , query]) => query)).toEqual([
    { ...imported, offset: 0 },
    { ...imported, offset: 1000 },
  ]);
});

it("asks no second time after a query that ran into its deadline", async () => {
  queryShellPost.mockRejectedValue(TIMED_OUT);
  expect(await importIdsInLedger(ledger, ["a"])).toBeNull();
  await expect(askPostings("Assets:Bank")).rejects.toBe(TIMED_OUT);
  expect(getJournal).not.toHaveBeenCalled();
});

it("leaves the journal alone when the query has its answer", async () => {
  queryShellPost.mockResolvedValue({
    data: { success: true, data: { result: { types: [], rows: [] } } },
  });
  expect(await importIdsInLedger(ledger, ["a"])).toEqual(new Set());
  expect(await askPostings("Assets:Bank")).toEqual([]);
  expect(getJournal).not.toHaveBeenCalled();
});
