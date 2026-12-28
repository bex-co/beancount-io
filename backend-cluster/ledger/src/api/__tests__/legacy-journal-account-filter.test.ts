import http from "node:http";
import type { DirectiveJson } from "@rustledger/wasm";
import { buildApp } from "@/server/start-server";
import { runLegacyJournal } from "@/features/ledger/service/ledger-legacy-journal";
import { buildEntryIdMap } from "@/foundation/rustledger/entry-hash";
import * as workerPool from "@/foundation/rustledger/rustledger-worker-pool";

// The legacy journal's account filter runs in the worker pool, as the other
// filtered endpoints' does: under its time limit, off the request thread.

const usd = (number: string) => ({ number, currency: "USD" });
const txn = (date: string, flag: string, postings: [string, string][]) => ({
  type: "transaction",
  date,
  flag,
  payee: "Cafe",
  narration: "lunch",
  tags: [],
  links: [],
  meta: {},
  postings: postings.map(([account, number]) => ({
    account,
    units: usd(number),
    meta: {},
  })),
});
const open = (account: string) => ({
  type: "open",
  date: "2024-01-01",
  account,
  currencies: [],
  meta: {},
});

const mockDirectives = [
  open("Assets:Cash"),
  open("Assets:CashApp"),
  open("Expenses:Food"),
  open("Equity:Opening"),
  { type: "commodity", date: "2024-01-01", currency: "USD", meta: {} },
  {
    type: "pad",
    date: "2024-01-02",
    account: "Assets:Cash",
    source_account: "Equity:Opening",
    meta: {},
  },
  {
    type: "balance",
    date: "2024-01-03",
    account: "Assets:Cash",
    amount: usd("100"),
    meta: {},
  },
  txn("2024-01-04", "*", [
    ["Expenses:Food", "10"],
    ["Assets:Cash", "-10"],
  ]),
  txn("2024-01-05", "!", [
    ["Assets:CashApp", "5"],
    ["Expenses:Food", "-5"],
  ]),
  {
    type: "note",
    date: "2024-01-06",
    account: "Assets:CashApp",
    comment: "linked",
    meta: {},
  },
  {
    type: "custom",
    date: "2024-01-07",
    custom_type: "goal",
    values: [{ type: "account", value: "Assets:Cash" }],
    meta: {},
  },
  {
    type: "event",
    date: "2024-01-08",
    event_type: "city",
    value: "Paris",
    meta: {},
  },
  { type: "close", date: "2024-01-10", account: "Assets:CashApp", meta: {} },
] as unknown as DirectiveJson[];

jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: async () => ({ directives: mockDirectives, errors: [] }),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  ...jest.requireActual("@/foundation/clients/load-cached-ledger-file-map"),
  loadCachedFileMapForRepo: async () => ({
    files: { "main.bean": "" },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
  }),
}));

const AUTH = `Basic ${Buffer.from("alice:synthetic-password").toString("base64")}`;

let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer(buildApp().callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

afterEach(() => jest.restoreAllMocks());

const journal = async (query: Record<string, string>) => {
  const response = await fetch(
    `${base}/legacy/journal/alice/books?${new URLSearchParams(query)}`,
    { headers: { authorization: AUTH } },
  );
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
    body: (await response.json()) as Record<string, unknown>,
  };
};

/** The shared pool, with `filter` tasks sent to `pool` instead. */
function filterThrough(
  pool: workerPool.RustledgerWorkerPool,
): jest.SpyInstance {
  return jest
    .spyOn(workerPool.getRustledgerWorkerPool(), "filter")
    .mockImplementation((...args) => pool.filter(...args));
}

/** A worker that takes a task and never answers it. */
function busyWorker(): workerPool.WorkerLike {
  const worker = {
    on: () => worker,
    postMessage: () => undefined,
    terminate: async () => 1,
    unref: () => undefined,
  } as unknown as workerPool.WorkerLike;
  return worker;
}

describe("GET /legacy/journal account filter", () => {
  it("answers other requests while it runs, and ends by its limit", async () => {
    const pool = new workerPool.RustledgerWorkerPool({
      workerCount: 1,
      filterTimeoutMs: 1_000,
      workerFactory: busyWorker,
    });
    const filter = filterThrough(pool);
    let settled = false;
    const filtered = journal({ account_filter: "^Assets:Cash$" }).finally(
      () => (settled = true),
    );
    while (filter.mock.calls.length === 0 && !settled) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const other = await journal({ first: "1" });

    expect(settled).toBe(false);
    expect(other.status).toBe(200);
    expect(await filtered).toEqual({
      status: 503,
      retryAfter: "1",
      body: {
        success: false,
        error: "RustLedger worker is temporarily unavailable",
        code: null,
        details: null,
      },
    });
    await pool.close();
  });

  it("answers a full queue as 429 with a wait", async () => {
    const pool = new workerPool.RustledgerWorkerPool({
      workerCount: 1,
      maxQueueDepth: 0,
      workerFactory: busyWorker,
    });
    pool.filter([], {}).catch(() => undefined);
    filterThrough(pool);

    const refused = await journal({ account_filter: "Assets:Cash" });

    expect(refused).toMatchObject({
      status: 429,
      retryAfter: "1",
      body: { success: false },
    });
    await pool.close();
  });

  it("answers a pattern Python's re cannot compile as 400", async () => {
    const refused = await journal({ account_filter: "[expenses" });

    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({
      success: false,
      error: expect.stringMatching(/^Invalid account filter '\[expenses': /),
    });
  });

  it("selects, orders and pages entries as matching in place does", async () => {
    const directives = mockDirectives;
    const ids = buildEntryIdMap(directives);
    const hashes = (entries: unknown) =>
      (entries as { entry_hash: string }[]).map((entry) => entry.entry_hash);
    const inPlace = (args: Parameters<typeof runLegacyJournal>[1]) =>
      hashes(
        runLegacyJournal(
          directives,
          { ...args, detailed: true },
          ids,
          new Map(),
        ),
      );

    for (const filter of [
      "Assets:Cash",
      "Equity:Opening",
      "cash",
      "^Assets:Cash(App)?$",
      "Food|App",
      "Nothing",
      " ",
      "",
    ]) {
      const { status, body } = await journal({
        account_filter: filter,
        detailed: "true",
      });
      expect(status).toBe(200);
      expect(hashes(body.data)).toEqual(inPlace({ accountFilter: filter }));
    }
    const paged = await journal({
      account_filter: "Assets:Cash",
      detailed: "true",
      sort_order: "asc",
      after: "0",
      first: "2",
    });
    const page = inPlace({
      accountFilter: "Assets:Cash",
      sortOrder: "asc",
      after: "0",
      first: 2,
    });
    expect(page).toHaveLength(2);
    expect(hashes(paged.body.data)).toEqual(page);
  });

  it("reads a pad's own account and no custom value's", async () => {
    const typesFor = async (filter: string) =>
      (
        (await journal({ account_filter: filter, sort_order: "asc" })).body
          .data as { type: string; flag?: string }[]
      ).map(({ type, flag }) => (flag ? `${type} ${flag}` : type));

    expect(await typesFor("Assets:Cash")).toEqual([
      "Open",
      "Pad",
      "Balance",
      "Transaction *",
    ]);
    // The pad names Equity:Opening as its source only.
    expect(await typesFor("Equity:Opening")).toEqual(["Open"]);
  });
});
