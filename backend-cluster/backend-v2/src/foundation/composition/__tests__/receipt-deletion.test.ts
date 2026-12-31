import "reflect-metadata";
import { config as shippedConfig } from "@/config/config";
import { inMemoryReceiptCleanups } from "@/features/s3/data/receipt-cleanup-model/__tests__/in-memory-receipt-cleanups";
import { startObjectStore } from "@/features/s3/__tests__/fake-object-store";
import { FavaApiError } from "@/foundation/fava";
import { createReceiptCleanupJob } from "@/scheduler/jobs/receipt-cleanup-job";
import type { Identity } from "@/server/api/identity";
import {
  fakeClockOnly,
  shortenTimeLimits,
} from "@/shared/__tests__/helpers/fake-time";
import { logger } from "@/shared/logger";
import {
  buildServiceLayer,
  buildWorkflowLayer,
  type AppLayers,
  type ClientFactoryLayer,
  type DatabaseLayer,
} from "..";

/**
 * What becomes of the stored receipts when their ledger, or its owner's
 * account, is deleted. The layers are the shipped ones over a loopback S3
 * store; the host, the billing providers and the tables are stand-ins, and
 * the database refuses what Postgres refuses in a failed transaction.
 */
jest.mock("@/shared/logger", () => {
  const log = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: () => log,
  };
  return { logger: log };
});

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date("2026-12-01T20:00:00Z");
const CREATED = "2026-06-01T09:00:00Z";
const ALICE: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};
const LEDGER = { identity: ALICE, ledgerId: "alice/books" };
const UPLOADS = ["tmp/usr_alice/2026-12-01-statemnt.csv"];
const OTHERS = [
  "assets/repo_4/2026-09-01-abcdefgh.pdf",
  "assets/repo_421/2026-09-01-abcdefgh.pdf",
  "tmp/usr_alicea/2026-12-01-statemnt.csv",
];
const input = {
  date: "2026-12-01",
  payee: "Synthetic Cafe",
  description: "Coffee",
  postings: [
    { account: "Expenses:Food", amountNumber: "5.00", amountCurrency: "USD" },
    { account: "Assets:Cash", amountNumber: "-5.00", amountCurrency: "USD" },
  ],
  documentAccount: "Assets:Cash",
};

const closing: (() => Promise<void>)[] = [];

async function setup({ receiptDeletion = true, bucket = "fixture" } = {}) {
  const store = await startObjectStore();
  closing.push(store.close);
  const config = {
    ...shippedConfig,
    receiptDeletion,
    tempAssetS3: {
      ...shippedConfig.tempAssetS3,
      region: "us-east-1",
      endpoint: store.endpoint,
      bucket,
      accessKeyId: "x",
      secretAccessKey: "x",
    },
  };
  const cleanups = inMemoryReceiptCleanups();

  /** The host's repositories, by ID; `bob/shared` is Alice's to use, not hers. */
  const repos = new Map([
    [42, "alice/books"],
    [43, "alice/travel"],
    [77, "bob/shared"],
  ]);
  const host = {
    createdAt: CREATED,
    accountExists: true,
    /** Answers for the owned-ledger list, first to last; then the real one. */
    listFailures: [] as (number | undefined)[],
    lists: 0,
    /** How long each answer of that list takes. */
    listMs: 0,
    /** Refuses to delete a ledger or an account, or does it and never says so. */
    onDelete: undefined as "refuse" | "lose the answer" | undefined,
    /** Fails the lookup of a single ledger. */
    lookupFails: false,
  };
  let waited = 0;
  const now = performance.now.bind(performance);
  jest.spyOn(performance, "now").mockImplementation(() => now() + waited);
  const ok = (data?: unknown) => ({ data: { success: true, data } });
  const view = (id: number) => ({
    id,
    full_name: repos.get(id),
    created_at: host.createdAt,
  });
  const find = (owner: string, name: string) => {
    for (const [id, fullName] of repos)
      if (fullName === `${owner}/${name}`) return id;
    throw new FavaApiError("missing", 404);
  };
  const remove = (ids: number[]) => {
    if (host.onDelete === "refuse") throw new FavaApiError("no", 503);
    ids.forEach((id) => repos.delete(id));
    if (host.onDelete)
      throw new FavaApiError("late", undefined, undefined, true);
    return ok();
  };
  const ownedBy = (owner: string) =>
    [...repos.keys()].filter((id) => repos.get(id)!.startsWith(`${owner}/`));
  const api = {
    ledgers: {
      getLedger: async (owner: string, name: string) => {
        if (host.lookupFails) throw new FavaApiError("no", 500);
        return ok(view(find(owner, name)));
      },
      listUserLedgers: async (owner: string) => {
        host.lists += 1;
        waited += host.listMs;
        if (host.listFailures.length > 0)
          throw new FavaApiError("no", host.listFailures.shift());
        if (!host.accountExists) throw new FavaApiError("missing", 404);
        return ok(ownedBy(owner).map(view));
      },
      deleteLedger: async (owner: string, name: string) =>
        remove([find(owner, name)]),
    },
    reports: {
      getLedgerBcioOptions: async () =>
        ok({ receipt_storage: "s3", default_file: "main.bean" }),
    },
    admin: {
      getLedgerByRepoId: async (id: number) => {
        if (!repos.has(id)) throw new FavaApiError("missing", 404);
        return ok(view(id));
      },
      deleteUser: async (owner: string) => {
        if (!host.accountExists) throw new FavaApiError("missing", 404);
        remove(ownedBy(owner));
        host.accountExists = false;
      },
    },
  };
  const gitea = {
    user: { userGetCurrent: async () => ({ data: { is_admin: true } }) },
    repositories: {
      repoGetById: async (id: number) => {
        if (!repos.has(id)) throw { status: 404 };
        return { data: view(id) };
      },
    },
  };

  /** A write that a failed transaction refuses, and what it wrote. */
  const written: string[] = [];
  const writes = (name: string) => (executor: unknown) =>
    (executor as { statement(run: () => unknown): Promise<unknown> }).statement(
      () => written.push(name),
    );
  const none = async () => [];
  const nothing = async () => undefined;
  const user = { id: "usr_alice", ledger_username: "alice" };
  const database = {
    db: cleanups.db,
    models: {
      receiptCleanup: cleanups.model,
      user: {
        getById: async () => (written.includes("user") ? null : user),
        getByIdForUpdate: nothing,
        deleteByUserId: writes("user"),
      },
      jwt: { deleteByUserId: writes("jwt") },
      apiKey: {
        deleteByUserId: writes("api keys"),
        revokePinnedToLedger: nothing,
      },
      oauthGrant: {
        revokeAllForUser: writes("grants"),
        revokePinnedToLedger: nothing,
      },
      plaidItem: {
        getByUserId: none,
        getByLedgerRepoId: none,
        deleteByUserId: writes("banks"),
        deleteByLedgerRepoId: writes("ledger banks"),
      },
      paidCustomer: {
        findByUserId: async () => [{ id: "paid" }],
        deleteByUserId: writes("customers"),
      },
      oidcIdentity: { deleteByUserId: writes("oidc") },
      storeSubscription: {
        findByUserId: none,
        releaseByUserId: writes("stores"),
      },
      billingIdentity: { deleteByUserId: writes("store tokens") },
      emailToken: { deleteByUserId: nothing },
      magicLinkToken: { deleteByUserId: nothing },
    },
  } as unknown as DatabaseLayer;
  const clients = {
    favaClientFactory: {
      getAdminClient: () => api,
      getPublicApiClient: async () => api,
    },
    giteaClientFactory: { getAdminApiClient: () => gitea },
    plaidClient: {},
    sendgrid: {},
    cacheHelper: {},
  } as unknown as ClientFactoryLayer;
  const services = buildServiceLayer({ database, clients, config });
  jest
    .spyOn(services.authorization, "authorizeOrThrow")
    .mockResolvedValue({} as never);
  jest
    .spyOn(services.ledgerEntryWriter, "writeBulkEntries")
    .mockResolvedValue({ success: true } as never);
  jest
    .spyOn(services.stripe, "listSubscriptions")
    .mockResolvedValue([{ id: "sub_1", clientId: "web" }] as never);
  const cancelBilling = jest
    .spyOn(services.stripe, "deleteSubscription")
    .mockResolvedValue({ success: true } as never);
  const workflows = buildWorkflowLayer({ database, clients, services, config });
  const layers = { database, clients, services, workflows } as AppLayers;

  for (const key of [...UPLOADS, ...OTHERS])
    store.put(key, Buffer.from(key), new Date("2026-09-01T00:00:00Z"));
  /** Uploads a receipt and records it, as the apps do; its stored key. */
  const addReceipt = async (ledgerId: string, repoId: number, name: string) => {
    const file = `2026-12-01-${name}.pdf`;
    store.put(`tmp/usr_alice/${file}`, Buffer.from(name));
    await workflows.ledgerReceipt.insertReceiptTransaction({
      ledgerId,
      receiptObjectKey: `tmp/usr_alice/${file}`,
      input,
      identity: ALICE,
    });
    return `assets/repo_${repoId}/${file}`;
  };
  const receipts = bucket
    ? [
        await addReceipt("alice/books", 42, "aaaaaaaa"),
        await addReceipt("alice/travel", 43, "bbbbbbbb"),
        await addReceipt("bob/shared", 77, "cccccccc"),
      ]
    : [];
  expect(store.keys("").sort()).toEqual(
    [...receipts, ...UPLOADS, ...OTHERS].sort(),
  );
  store.requests.length = 0;
  jest.clearAllMocks();

  return {
    store,
    host,
    repos,
    cleanups,
    receipts,
    cancelBilling,
    written,
    deleteLedger: (dryRun = false) =>
      workflows.ledger.deleteLedger({ ...LEDGER, input: { dryRun } }),
    deleteAccount: () => services.account.deleteAccount(ALICE),
    addReceipt,
    /** Runs the daily job `days` days from now. */
    runAfter: async (days: number) => {
      jest.setSystemTime(Date.now() + days * DAY);
      await createReceiptCleanupJob(layers, config).task();
    },
  };
}

/** The repository IDs an error was logged for. */
const loggedErrors = () =>
  jest
    .mocked(logger.error)
    .mock.calls.map(
      ([, meta]) => (meta as { ledgerRepoId?: number }).ledgerRepoId,
    );

beforeEach(() => {
  jest.clearAllMocks();
  fakeClockOnly(NOW);
});
afterEach(async () => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  await Promise.all(closing.splice(0).map((close) => close()));
});

describe("deleting a ledger", () => {
  it("leaves its receipts for a week, then removes them and no other ledger's", async () => {
    const f = await setup();
    const [books, ...rest] = f.receipts;

    await expect(f.deleteLedger()).resolves.toMatchObject({ dryRun: false });
    expect(f.store.requests).toEqual([]);
    expect(f.store.get(books)).toBeDefined();
    expect(f.cleanups.rows()).toMatchObject([
      {
        ledgerRepoId: 42,
        ledgerCreatedAt: new Date(CREATED),
        recordedAt: NOW,
        missingSince: null,
      },
    ]);

    await f.runAfter(1);
    await f.runAfter(6);
    expect(f.store.get(books)).toBeDefined();
    await f.runAfter(1);
    expect(f.store.keys("").sort()).toEqual(
      [...rest, ...UPLOADS, ...OTHERS].sort(),
    );
    expect(f.cleanups.rows()).toEqual([]);
  });

  it("that is refused fails as before and leaves every receipt, and the next run forgets it", async () => {
    const f = await setup();
    f.host.onDelete = "refuse";

    await expect(f.deleteLedger()).rejects.toMatchObject({
      category: "SERVICE_UNAVAILABLE",
    });
    expect(f.cleanups.rows()).toHaveLength(1);
    await f.runAfter(1);
    expect(f.cleanups.rows()).toEqual([]);
    await f.runAfter(30);
    expect(f.store.keys("assets/repo_42/")).toHaveLength(1);
  });

  it("whose answer was lost still has its receipts removed", async () => {
    const f = await setup();
    f.host.onDelete = "lose the answer";

    await expect(f.deleteLedger()).resolves.toMatchObject({ dryRun: false });
    await f.runAfter(1);
    await f.runAfter(7);
    expect(f.store.keys("assets/repo_42/")).toEqual([]);
  });

  it("that is refused, then repeated, counts from the second time", async () => {
    const f = await setup();
    f.host.onDelete = "refuse";
    await expect(f.deleteLedger()).rejects.toThrow();

    // The ledger goes on being used, and only then is really deleted.
    jest.setSystemTime(NOW.getTime() + 5 * HOUR);
    await f.addReceipt("alice/books", 42, "dddddddd");
    f.host.onDelete = undefined;
    await f.deleteLedger();
    expect(f.cleanups.rows()).toMatchObject([
      { ledgerRepoId: 42, recordedAt: new Date(NOW.getTime() + 5 * HOUR) },
    ]);

    await f.runAfter(1);
    await f.runAfter(7);
    expect(f.store.keys("assets/repo_42/")).toEqual([]);
  });

  it("works while the table is missing, and logs that its receipts stay", async () => {
    const f = await setup();
    f.cleanups.table.missing = true;

    await expect(f.deleteLedger()).resolves.toMatchObject({ dryRun: false });
    expect(f.repos.has(42)).toBe(false);
    // The failed insert did not stop the bank rows from going.
    expect(f.written).toEqual(["ledger banks"]);
    expect(loggedErrors()).toEqual([42]);
  });

  it.each(["", "not a date", "0001-01-01T00:00:00Z", null])(
    "works when Gitea gives its creation time as %j, and queues nothing",
    async (createdAt) => {
      const f = await setup();
      f.host.createdAt = createdAt as string;

      await f.deleteLedger();
      expect(f.repos.has(42)).toBe(false);
      expect(f.cleanups.rows()).toEqual([]);
      expect(loggedErrors()).toEqual([42]);
    },
  );

  it("works when its ID cannot be read, and logs that its receipts stay", async () => {
    const f = await setup();
    f.host.lookupFails = true;

    await f.deleteLedger();
    expect(f.repos.has(42)).toBe(false);
    expect(f.cleanups.rows()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("receipts are not queued"),
      expect.objectContaining({ ledgerName: "books" }),
    );
  });

  it("works without a bucket", async () => {
    const f = await setup({ bucket: "" });
    await f.deleteLedger();
    expect(f.repos.has(42)).toBe(false);
    await f.runAfter(1);
    await f.runAfter(7);
    expect(f.store.requests).toEqual([]);
  });

  it("queues nothing on a preview", async () => {
    const f = await setup();
    await f.deleteLedger(true);
    expect(f.cleanups.rows()).toEqual([]);
  });
});

describe("deleting an account", () => {
  /** What the deletion itself writes, whatever happens to the receipts. */
  const deleted = [
    "banks",
    "customers",
    "jwt",
    "grants",
    "api keys",
    "oidc",
    "stores",
    "store tokens",
    "user",
  ];

  it("queues every ledger it owns and no shared one, and removes its unfinished uploads", async () => {
    const f = await setup();
    const [books, travel, shared] = f.receipts;

    await expect(f.deleteAccount()).resolves.toBe(true);
    expect(f.cleanups.rows().map((row) => row.ledgerRepoId)).toEqual([42, 43]);
    expect(f.store.keys("").sort()).toEqual([...f.receipts, ...OTHERS].sort());

    await f.runAfter(1);
    await f.runAfter(7);
    expect(f.store.get(books)).toBeUndefined();
    expect(f.store.get(travel)).toBeUndefined();
    expect(f.store.keys("").sort()).toEqual([shared, ...OTHERS].sort());
  });

  it("touches storage neither then nor later with RECEIPT_DELETION off, as shipped", async () => {
    expect(shippedConfig.receiptDeletion).toBe(false);
    const f = await setup({ receiptDeletion: false });

    await f.deleteAccount();
    expect(f.cleanups.rows()).toHaveLength(2);
    await f.runAfter(1);
    await f.runAfter(30);
    expect(f.store.requests).toEqual([]);
    expect(f.store.keys("").sort()).toEqual(
      [...f.receipts, ...UPLOADS, ...OTHERS].sort(),
    );
  });

  it.each([
    ["never answers", { never: true }],
    ["is down", { list: 500 }],
    ["refuses", { list: 403 }],
  ])(
    "completes, billing cancelled, with a store that %s",
    async (_why, answers) => {
      const f = await setup();
      const limits = shortenTimeLimits(1_500);
      Object.assign(f.store.answers, answers);

      await expect(f.deleteAccount()).resolves.toBe(true);
      expect(f.cancelBilling).toHaveBeenCalledTimes(1);
      expect(f.written).toEqual(deleted);
      expect(limits).toHaveBeenCalledWith(10_000);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("uploads"),
        expect.objectContaining({ userId: "usr_alice" }),
      );
    },
  );

  it("keeps the uploads of an account whose deletion stops halfway, and a retry completes it", async () => {
    const f = await setup();
    f.cancelBilling.mockResolvedValueOnce({ success: false } as never);

    // The purge has happened, and then billing refuses.
    await expect(f.deleteAccount()).rejects.toThrow();
    expect(f.host.accountExists).toBe(false);
    expect(f.store.keys("tmp/usr_alice/")).toEqual(UPLOADS);

    await expect(f.deleteAccount()).resolves.toBe(true);
    expect(f.written).toEqual(deleted);
    expect(f.store.keys("tmp/usr_alice/")).toEqual([]);
    // The first attempt queued them; Gitea had no account to list by the second.
    expect(f.cleanups.rows().map((row) => row.ledgerRepoId)).toEqual([42, 43]);
  });

  it("completes for an account Gitea does not know", async () => {
    const f = await setup();
    f.host.accountExists = false;

    await expect(f.deleteAccount()).resolves.toBe(true);
    expect(f.written).toEqual(deleted);
    expect(f.cleanups.rows()).toEqual([]);
    expect(f.host.lists).toBe(1);
  });

  it("completes while the table is missing, and without a bucket", async () => {
    const f = await setup({ bucket: "" });
    f.cleanups.table.missing = true;

    await expect(f.deleteAccount()).resolves.toBe(true);
    expect(f.written).toEqual(deleted);
    expect(loggedErrors()).toEqual([42, 43]);
  });

  it("whose purge fails stops as before, and the next run forgets its ledgers", async () => {
    const f = await setup();
    f.host.onDelete = "refuse";

    await expect(f.deleteAccount()).rejects.toThrow();
    expect(f.cancelBilling).not.toHaveBeenCalled();
    expect(f.written).toEqual([]);
    await f.runAfter(1);
    expect(f.cleanups.rows()).toEqual([]);
    expect(f.store.requests).toEqual([]);
  });

  it.each([
    ["a 503", 503],
    ["a 500", 500],
    ["a 429", 429],
    ["no answer", undefined],
  ])(
    "reads its ledgers once more after %s, and queues them",
    async (_why, failure) => {
      const f = await setup();
      f.host.listFailures = [failure];

      await f.deleteAccount();
      expect(f.host.lists).toBe(2);
      expect(f.cleanups.rows().map((row) => row.ledgerRepoId)).toEqual([
        42, 43,
      ]);
    },
  );

  it.each([
    ["after 9 s once more", 9_000, 2],
    // The ledger client's own limit: the list was never answered.
    ["after 90 s not again, so its owner waits no longer", 90_000, 1],
  ])(
    "reads its ledgers %s when the list fails",
    async (_why, listMs, lists) => {
      const f = await setup();
      f.host.listMs = listMs;
      f.host.listFailures = [undefined];

      await expect(f.deleteAccount()).resolves.toBe(true);
      expect(f.written).toEqual(deleted);
      expect(f.host.lists).toBe(lists);
      expect(f.cleanups.rows()).toHaveLength(lists === 2 ? 2 : 0);
    },
  );

  it.each([
    ["500 every time, as one unreadable repository makes it", 500, 2],
    ["403, which reading again would not change", 403, 1],
  ])(
    "completes when its ledger list answers %s",
    async (_why, failure, lists) => {
      const f = await setup();
      f.host.listFailures = Array(9).fill(failure);

      await expect(f.deleteAccount()).resolves.toBe(true);
      expect(f.written).toEqual(deleted);
      expect(f.host.lists).toBe(lists);
      expect(f.cleanups.rows()).toEqual([]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("receipts are not queued"),
        expect.objectContaining({ userId: "usr_alice" }),
      );
    },
  );
});
