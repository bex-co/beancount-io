import type { DirectiveJson } from "@rustledger/wasm";
import type { SerializableTreeNodePublic } from "@/foundation/ledger-api-types";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import {
  buildEntryIdMap,
  markUncategorizedDirective,
  markUnbookedDirective,
  parseLedgerFiles,
} from "@/foundation/rustledger";
import { LedgerAccountService } from "../ledger-account-service";
import { LedgerDataService } from "../ledger-data-service";
import { LedgerFinanceService } from "../ledger-finance-service";
import { LedgerJournalService } from "../ledger-journal-service";

/**
 * w21/678: a sale that matches no lot is reported ("No matching lot"), but the
 * engine keeps it half booked and every balance counted it: cash +600, broker
 * -5 VTI, no gains, so the trial balance did not sum to zero. Beancount drops
 * such an entry. The parse is scripted (WASM-free); the engine's own marking is
 * checked against the real engine by `unbookedTransactions`' cases and the
 * milestone's live probe.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

type Tree = SerializableTreeNodePublic;
type Posting = Extract<DirectiveJson, { type: "transaction" }>["postings"][0];
const params = { ledgerId: "synthetic/qa", userId: "synthetic-user" };
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
});
const txn = (
  date: string,
  narration: string,
  postings: Posting[],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const units = (account: string, number: string, currency: string): Posting => ({
  account,
  units: { number, currency },
});

/**
 * `fee` adds an `Expenses:Fees 10.00 USD` leg to the sale. `lunch` adds a
 * transaction with two postings and no amount, which stock refuses before it
 * books anything and keeps no entry for (w31-routine/215).
 */
function fixture({ fee = false, lunch = false } = {}): DirectiveJson[] {
  const sell = txn("2026-03-01", "QA Sell", [
    {
      ...units("Assets:Broker", "-5", "VTI"),
      cost: { number: { kind: "per_unit", value: "101.00" }, currency: "USD" },
      price: { number: "120.00", currency: "USD" },
    },
    units("Assets:BrCash", "600.00", "USD"),
    ...(fee ? [units("Expenses:Fees", "10.00", "USD")] : []),
    { account: "Income:Gains" },
  ]);
  markUnbookedDirective(sell);
  const refused = txn("2026-03-05", "QA Lunch", [
    { account: "Expenses:Fees" },
    { account: "Assets:BrCash" },
  ]);
  markUnbookedDirective(refused);
  markUncategorizedDirective(refused);
  return [
    ...[
      "Assets:Broker",
      "Assets:BrCash",
      "Equity:Opening",
      "Income:Gains",
      "Expenses:Fees",
    ].map(open),
    txn("2026-01-02", "QA Fund", [
      units("Assets:BrCash", "5000.00", "USD"),
      units("Equity:Opening", "-5000.00", "USD"),
    ]),
    txn("2026-02-01", "QA Buy", [
      {
        ...units("Assets:Broker", "10", "VTI"),
        cost: {
          number: { kind: "per_unit", value: "100.00" },
          currency: "USD",
          date: "2026-02-01",
        },
      },
      units("Assets:BrCash", "-1000.00", "USD"),
    ]),
    sell,
    ...(lunch ? [refused] : []),
  ];
}

/** The entry ID of the default fixture's transaction with this narration. */
function entryIdOf(narration: string): string | undefined {
  const directives = fixture();
  const entry = directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === narration,
  );
  return entry && buildEntryIdMap(directives).get(entry);
}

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
    valid: false,
    errors: [],
    options: { operating_currencies: ["USD"], title: null },
    directives,
    directiveCount: directives.length,
  });
}

function find(node: Tree, account: string): Tree | undefined {
  if (node.account === account) return node;
  for (const child of node.children) {
    const found = find(child, account);
    if (found) return found;
  }
  return undefined;
}

const finance = () => new LedgerFinanceService(factory as never, {} as never);

describe("a ledger with a sale that failed booking", () => {
  beforeEach(() => configure(fixture()));

  it("leaves the sale out of the trial balance, as Beancount does", async () => {
    const report = await finance().getTrialBalance({
      ...params,
      conversion: "at_cost",
    });
    const cash = find(report.assets_hierarchy_data, "Assets:BrCash");
    const broker = find(report.assets_hierarchy_data, "Assets:Broker");
    expect(cash?.balance).toEqual({ USD: "4000.00" });
    // 10 VTI at cost 100.00, none sold: 10 x 100.00 keeps both places of the
    // cost, as Python's Decimal multiplies (w22/016).
    expect(broker?.balance).toEqual({ USD: "1000.00" });
    // Nothing realized: the interpolated gains leg never existed.
    expect(find(report.income_hierarchy_data, "Income:Gains")?.balance).toEqual(
      {},
    );
  });

  it("still reports the month of the sale, empty, as Fava does", async () => {
    configure(fixture({ fee: true }));
    const report = await finance().getIncomeStatement({
      ...params,
      interval: "month",
    });
    expect(report.expenses_data.map((row) => [row.date, row.balance])).toEqual([
      ["2026-01-31", {}],
      ["2026-02-28", {}],
      ["2026-03-31", {}],
    ]);
    expect(
      find(report.expenses_hierarchy_data, "Expenses:Fees")?.balance,
    ).toEqual({});
  });

  it("still holds the 10 VTI in units", async () => {
    const report = await finance().getTrialBalance({
      ...params,
      conversion: "units",
    });
    expect(
      find(report.assets_hierarchy_data, "Assets:Broker")?.balance,
    ).toEqual({ VTI: "10" });
  });

  it("still counts nothing from it before a time window", async () => {
    const report = await finance().getTrialBalance({
      ...params,
      time: "2026-04",
      conversion: "at_cost",
    });
    expect(
      find(report.assets_hierarchy_data, "Assets:BrCash")?.balance,
    ).toEqual({ USD: "4000.00" });
  });
});

describe("the account journal of a ledger with a sale that failed booking", () => {
  beforeEach(() => configure(fixture()));
  const journal = () => new LedgerJournalService(factory as never, {} as never);

  it("lists the sale but moves no running balance", async () => {
    const result = await journal().getAccountJournal({
      ...params,
      query: { account: "Assets:BrCash", conversion: "units" },
    });
    const rows = result.items.map((row) => ({
      narration: (row.entry as { narration?: string }).narration,
      balance: row.balance,
    }));
    expect(rows.map((row) => row.narration)).toEqual([
      "QA Sell",
      "QA Buy",
      "QA Fund",
    ]);
    // Newest first: the sale shows the balance as it stood, 4000.
    expect(rows[0].balance).toEqual({ USD: "4000.00" });
    expect(rows[1].balance).toEqual({ USD: "4000.00" });
  });
});

/**
 * w31-routine/376: with a `time` window, the account journal clamped the sale into
 * its opening balances, so cash opened 600 high and the broker 5 VTI short.
 * Each expected opening is Fava 1.31's `account_journal` over the same
 * window; the hosted journal also lists the sale inside the window, on
 * purpose, with no change to the balance.
 */
describe("the account journal of a ledger with a sale that failed booking, in a time window", () => {
  beforeEach(() => configure(fixture()));
  const journal = () => new LedgerJournalService(factory as never, {} as never);
  const rows = async (account: string, conversion: string, time: string) =>
    (
      await journal().getAccountJournal({
        ...params,
        query: { account, conversion, time },
      })
    ).items.map((row) => {
      const entry = row.entry as { narration?: string; not_booked?: boolean };
      return {
        narration: entry.narration,
        not_booked: entry.not_booked ?? false,
        change: row.change,
        balance: row.balance,
      };
    });

  it("opens a window after the sale on the cash it never moved", async () => {
    const [opening] = await rows("Assets:BrCash", "units", "2026-04");
    expect(opening).toEqual({
      narration: "Opening balance for 'Assets:BrCash' (Summarization)",
      not_booked: false,
      change: { USD: "4000.00" },
      balance: { USD: "4000.00" },
    });
  });

  it("opens the broker on the 10 VTI it still holds, in units and at cost", async () => {
    const [units] = await rows("Assets:Broker", "units", "2026-04");
    expect(units.balance).toEqual({ VTI: "10" });
    const [cost] = await rows("Assets:Broker", "at_cost", "2026-04");
    expect(cost.balance).toEqual({ USD: "1000.00" });
  });

  it("lists a sale inside the window, moving no balance", async () => {
    const [sale, opening] = await rows("Assets:BrCash", "units", "2026-03");
    expect(sale).toEqual({
      narration: "QA Sell",
      not_booked: true,
      change: {},
      balance: { USD: "4000.00" },
    });
    expect(opening.balance).toEqual({ USD: "4000.00" });
  });

  it("lists the sale where it falls among the day's entries, as without a window", async () => {
    const coffee = txn("2026-03-01", "QA Coffee", [
      units("Expenses:Fees", "5.00", "USD"),
      units("Assets:BrCash", "-5.00", "USD"),
    ]);
    configure([...fixture(), coffee]);
    const narrations = async (time?: string) =>
      (
        await journal().getJournal({ ...params, query: { time, limit: 100 } })
      ).data
        .map((item) => item.narration)
        .filter(
          (narration) => narration === "QA Sell" || narration === "QA Coffee",
        );
    expect(await narrations("2026-03")).toEqual(await narrations());
    expect(await narrations()).toEqual(["QA Coffee", "QA Sell"]);
    const [later, sale] = await rows("Assets:BrCash", "units", "2026-03");
    expect([later.balance, sale.balance]).toEqual([
      { USD: "3995.00" },
      { USD: "4000.00" },
    ]);
  });
});

/**
 * w31-routine/312: the account page, Cash Flow, Budget, Statistics and Accounts read
 * through `LedgerDataService` and `LedgerAccountService`, which still counted
 * the sale. Every expected value is Fava 1.31's on the same ledger: stock
 * keeps the sale with no postings, so it is in no balance or posting count,
 * but it is still an entry, and its month is still in the report's span.
 */
describe("the account and statistics reads of a ledger with a sale that failed booking", () => {
  beforeEach(() => configure(fixture()));
  const data = () => new LedgerDataService(factory as never, {} as never);
  const accounts = () =>
    new LedgerAccountService(factory as never, {} as never);

  it("charts the account page without the sale", async () => {
    const report = await data().getAccountReport({
      ...params,
      accountName: "Assets:BrCash",
      interval: "month",
    });
    expect(report.linechart_data).toEqual([
      { date: "2026-01-02", balance: { USD: "5000.00" } },
      { date: "2026-02-01", balance: { USD: "4000.00" } },
    ]);
    expect(report.interval_totals_data).toEqual([
      { date: "2026-01-31", balance: { USD: "5000.00" } },
      { date: "2026-02-28", balance: { USD: "-1000.00" } },
      { date: "2026-03-31", balance: {} },
    ]);
    expect(report.account_balance_data.at(-1)).toEqual({
      date: "2026-03-31",
      balance: { USD: "4000.00" },
    });
  });

  it("gives no interval total for a leg of the sale", async () => {
    configure(fixture({ fee: true }));
    const totals = await data().getIntervalTotals({
      ...params,
      accountName: "Expenses",
      interval: "month",
    });
    expect(totals.map((row) => [row.date, row.balance])).toEqual([
      ["2026-01-31", {}],
      ["2026-02-28", {}],
      ["2026-03-31", {}],
    ]);
  });

  it("keeps the sale out of the last entries and their balances", async () => {
    const entries = await data().getAccountLastEntries(params);
    expect(entries).toEqual(
      expect.arrayContaining([
        {
          account: "Assets:BrCash",
          date: "2026-02-01",
          balance: { USD: "4000.00" },
          entry_hash: entryIdOf("QA Buy"),
        },
        {
          account: "Assets:Broker",
          date: "2026-02-01",
          balance: { VTI: "10" },
          entry_hash: entryIdOf("QA Buy"),
        },
      ]),
    );
    expect(entries).toHaveLength(2);
  });

  it("keeps the sale out of a balance summarized before a time window", async () => {
    const entries = await data().getAccountLastEntries({
      ...params,
      time: "2026-04",
    });
    expect(
      entries.find((entry) => entry.account === "Assets:BrCash")?.balance,
    ).toEqual({ USD: "4000.00" });
  });

  it("counts no posting of the sale per account", async () => {
    expect(await data().getPostingsPerAccount(params)).toEqual([
      { account: "Assets:BrCash", count: 2 },
      { account: "Assets:Broker", count: 1 },
      { account: "Equity:Opening", count: 1 },
    ]);
  });

  it("still counts the sale as a transaction", async () => {
    const counts = await data().getEntriesCountPerType(params);
    expect(counts.find((row) => row.type === "Transaction")?.number).toBe(3);
  });

  it("gives account directives the booked balances and posting counts", async () => {
    const items = await accounts().getAccountDirectives("synthetic", "qa");
    const row = (account: string) =>
      items.find((item) => item.account === account);
    expect(row("Assets:BrCash")).toMatchObject({
      balance: { USD: "4000.00" },
      entryCount: 2,
      // The sale still names the account, so it still guards its deletion.
      referenceCount: 3,
    });
    expect(row("Assets:Broker")).toMatchObject({
      balance: { VTI: "10" },
      entryCount: 1,
      referenceCount: 2,
    });
    expect(row("Income:Gains")).toMatchObject({
      entryCount: 0,
      referenceCount: 1,
    });
  });

  it("dates an account's last entry by what stock keeps of the sale", async () => {
    const items = await accounts().getAccountsDetail("synthetic", "qa");
    const lastEntry = (account: string) =>
      items.find((item) => item.account === account)?.lastEntry?.date;
    expect(lastEntry("Assets:BrCash")).toBe("2026-02-01");
    expect(lastEntry("Income:Gains")).toBe("2026-01-01");
  });
});

describe("a ledger with a transaction stock refuses before booking", () => {
  beforeEach(() => configure(fixture({ lunch: true })));
  const data = () => new LedgerDataService(factory as never, {} as never);

  it("counts it as no entry, as stock keeps none", async () => {
    const counts = await data().getEntriesCountPerType(params);
    expect(counts.find((row) => row.type === "Transaction")?.number).toBe(3);
  });

  it("dates no last entry by it", async () => {
    const entries = await data().getAccountLastEntries(params);
    expect(
      entries.find((entry) => entry.account === "Assets:BrCash")?.date,
    ).toBe("2026-02-01");
  });
});
