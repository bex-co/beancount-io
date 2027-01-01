import "reflect-metadata";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { asc, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { config } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import type { DbExecutor } from "@/drizzle/drizzle";
import { PlaidAccountPostgresModel } from "@/features/plaid/data/plaid-account-model";
import { PlaidItemPostgresModel } from "@/features/plaid/data/plaid-item-model";
import { plaidItems } from "@/features/plaid/data/plaid-item-model/schema";
import { PlaidSyncLogPostgresModel } from "@/features/plaid/data/plaid-sync-log-model";
import { PlaidTransactionPostgresModel } from "@/features/plaid/data/plaid-transaction-model";
import { plaidTransactions } from "@/features/plaid/data/plaid-transaction-model/schema";
import { PlaidWebhookEventPostgresModel } from "@/features/plaid/data/plaid-webhook-event-model";
import { plaidWebhookEvents } from "@/features/plaid/data/plaid-webhook-event-model/schema";
import { buildServiceLayer, type AppLayers } from "@/foundation/composition";
import { createPlaidWebhookProcessorJob } from "@/scheduler/jobs/plaid-webhook-processor-job";
import { systemIdentity } from "@/server/api/identity";

/**
 * What a bank brings in once its user has signed in again (w31-routine/753),
 * against PostgreSQL. The services are the shipped ones, as is the job that
 * works on Plaid's notifications; Plaid, the ledger and the authorization
 * decision are not.
 */

jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (token: string) => token,
}));
// Asked for an account that the bank newly shares; it is a billed call.
jest.mock("@/features/llm/utils/suggest-account-mapping", () => ({
  suggestAccountMapping: async () => {
    throw new Error("no model here");
  },
}));

/** Divides every wait for a sync. */
let mockHaste = 1;
jest.mock("@/shared/with-timeout", () => {
  const { withTimeout } = jest.requireActual<
    typeof import("@/shared/with-timeout")
  >("@/shared/with-timeout");
  return {
    withTimeout: ((fn, ms, message) =>
      withTimeout(fn, ms / mockHaste, message)) as typeof withTimeout,
  };
});

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const LEDGER_ID = "o/l";
const LEDGER_REPO_ID = 42;
const LEDGER = {
  data: { success: true, data: { id: LEDGER_REPO_ID, full_name: LEDGER_ID } },
};
const BANK = "bank";
const me = systemIdentity("user_fixture");

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: DbExecutor;

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
}, 120_000);

afterAll(async () => {
  await closePool(pool);
  await container?.stop();
}, 60_000);

beforeEach(async () => {
  mockHaste = 1;
  await db.execute(sql`truncate ${plaidItems} cascade`);
  await db.execute(sql`truncate ${plaidWebhookEvents}`);
  // Its sign-in ended some time ago, and a sync was refused for it since.
  await db.insert(plaidItems).values({
    id: BANK,
    userId: me.userId,
    ledgerRepoId: LEDGER_REPO_ID,
    itemId: `item-${BANK}`,
    accessToken: BANK,
    institutionId: "ins_fixture",
    institutionName: "Example Bank",
    status: "requires_reauth",
    errorCode: "ITEM_LOGIN_REQUIRED",
    errorMessage: "fixture",
    transactionsCursor: "before",
  });
  await new PlaidAccountPostgresModel().create(db, {
    plaidItemId: BANK,
    accountId: "checking",
    accountName: "checking",
    accountType: "depository",
  });
  await new PlaidSyncLogPostgresModel().create(db, {
    userId: me.userId,
    plaidItemId: BANK,
    syncType: "webhook",
    startedAt: new Date(),
    status: "failed",
    errorMessage: "fixture",
  });
});

afterEach(() => jest.restoreAllMocks());

const refusal = (errorCode: string) =>
  Object.assign(new Error("Request failed with status code 400"), {
    isAxiosError: true,
    response: {
      status: 400,
      data: { error_code: errorCode, error_message: "fixture" },
    },
  });

/** A promise that the test settles. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

/** The server over a Plaid that holds `missed` since the last sync. */
function buildServer() {
  const plaid = {
    missed: ["charge-1", "charge-2"],
    accounts: ["checking"],
    /** Runs while Plaid answers a sync, and can refuse it. */
    during: undefined as (() => unknown) | undefined,
    syncs: 0,
    running: 0,
  };
  const plaidClient = {
    getItem: async () => ({ institutionId: "ins_fixture" }),
    getAccounts: async () =>
      plaid.accounts.map((accountId) => ({
        accountId,
        name: accountId,
        type: "depository",
        subtype: null,
        mask: null,
        currency: "USD",
      })),
    transactionsSync: async (_token: string, cursor?: string) => {
      plaid.syncs += 1;
      plaid.running += 1;
      try {
        await plaid.during?.();
      } finally {
        plaid.running -= 1;
      }
      return {
        added: (cursor === "before" ? plaid.missed : []).map(
          (transactionId) => ({
            transactionId,
            accountId: "checking",
            amount: 12.5,
            date: "2026-12-30",
            name: "Example Grocer",
            merchantName: null,
            category: null,
            isPending: false,
            pendingTransactionId: null,
          }),
        ),
        modified: [],
        removed: [],
        nextCursor: "after",
        hasMore: false,
      };
    },
  };
  const layers = {
    database: {
      db,
      models: {
        plaidItem: new PlaidItemPostgresModel(),
        plaidAccount: new PlaidAccountPostgresModel(),
        plaidTransaction: new PlaidTransactionPostgresModel(),
        plaidSyncLog: new PlaidSyncLogPostgresModel(),
      },
    },
    clients: {
      plaidClient,
      favaClientFactory: {
        getAdminClient: () => ({
          ledgers: { getLedger: async () => LEDGER },
          admin: { getLedgerByRepoId: async () => LEDGER },
        }),
      },
    },
  } as unknown as AppLayers;
  layers.services = buildServiceLayer({
    ...layers,
    config: {
      ...config,
      tempAssetS3: { ...config.tempAssetS3, region: "us-east-1" },
    },
  });
  jest
    .spyOn(layers.services.authorization, "authorizeOrThrow")
    .mockResolvedValue({} as never);
  const { plaidItem } = layers.services;

  return {
    plaid,
    /** What the dashboard's Reconnect asks for once Plaid's window is done. */
    refresh: () => plaidItem.refreshItemStatus(me, BANK, LEDGER_ID),
    reconcile: () => plaidItem.reconcileItemAccounts(me, BANK, LEDGER_ID),
    async reconnect() {
      await this.refresh();
      await this.reconcile();
    },
    /** One run of the job that works on the stored notifications. */
    run: createPlaidWebhookProcessorJob(layers, config).task,
    /** Runs of it until nothing waits any more, however long that takes. */
    async runAll() {
      for (let i = 0; i < 3; i += 1) {
        await passWaits();
        await this.run();
      }
    },
    /** The bank as its card on Manage Banks shows it. */
    card: async () => (await plaidItem.getItems(me, LEDGER_ID))[0],
  };
}

/** Plaid's own word, by default that the user has signed in again. */
const notify = (webhookType = "ITEM", webhookCode = "LOGIN_REPAIRED") =>
  db.insert(plaidWebhookEvents).values({
    id: `event-${webhookCode}`,
    webhookType,
    webhookCode,
    itemId: `item-${BANK}`,
    rawBody: "{}",
  });

/** Lets what an event waits for pass. */
const passWaits = () =>
  db
    .update(plaidWebhookEvents)
    .set({ nextRetryAt: new Date(Date.now() - 1000) })
    .where(sql`${plaidWebhookEvents.nextRetryAt} is not null`);

const events = () =>
  db
    .select()
    .from(plaidWebhookEvents)
    .orderBy(asc(plaidWebhookEvents.createdAt));

const staged = async () =>
  (
    await db
      .select({ id: plaidTransactions.transactionId })
      .from(plaidTransactions)
  )
    .map(({ id }) => id)
    .sort();

const MISSED = ["charge-1", "charge-2"];

describe("a bank whose user signs in again", () => {
  it("brings in what it missed when the dashboard is first, and once", async () => {
    const server = buildServer();

    await server.reconnect();

    // The dashboard reads the bank right after this.
    expect(await server.card()).toMatchObject({
      status: "active",
      lastSync: { status: "success", transactionsAdded: 2 },
    });
    expect(await staged()).toEqual(MISSED);

    await notify();
    await server.runAll();
    expect(server.plaid.syncs).toBe(1);
    expect(await staged()).toEqual(MISSED);
  });

  it("brings in what it missed when Plaid's notification is first, and once", async () => {
    const server = buildServer();
    await notify();
    await server.run();
    expect(await server.card()).toMatchObject({ status: "active" });

    await server.reconnect();

    expect(await server.card()).toMatchObject({
      lastSync: { status: "success", transactionsAdded: 2 },
    });
    await server.runAll();
    expect(server.plaid.syncs).toBe(1);
    expect(await staged()).toEqual(MISSED);
  });

  it.each([
    ["Plaid's notification alone", () => notify()],
    [
      "a status refresh alone",
      (server: ReturnType<typeof buildServer>) => server.refresh(),
    ],
  ])("is synced once after %s", async (_way, repair) => {
    const server = buildServer();
    await repair(server);
    await server.runAll();

    expect(server.plaid.syncs).toBe(1);
    expect(await staged()).toEqual(MISSED);
    expect(await server.card()).toMatchObject({
      status: "active",
      lastSync: { status: "success", transactionsAdded: 2 },
    });
  });

  it("is synced once when both say so at the same time", async () => {
    const server = buildServer();
    await notify();
    // Both have read that the bank waits for its user before either writes.
    const update = PlaidItemPostgresModel.prototype.updateForBinding;
    const bothThere = gate();
    let there = 0;
    jest
      .spyOn(PlaidItemPostgresModel.prototype, "updateForBinding")
      .mockImplementation(async function (
        this: PlaidItemPostgresModel,
        ...args
      ) {
        if (++there === 2) bothThere.open();
        await bothThere.opened;
        return update.apply(this, args);
      });

    await Promise.all([server.run(), server.refresh()]);
    expect(there).toBe(2);
    await server.runAll();

    expect(server.plaid.syncs).toBe(1);
    expect(await staged()).toEqual(MISSED);
  });

  it("shows a sync that failed, which is tried again", async () => {
    const server = buildServer();
    server.plaid.during = () => {
      throw refusal("INSTITUTION_DOWN");
    };
    const before = Date.now();

    await server.reconnect();

    expect(await server.card()).toMatchObject({
      status: "active",
      lastSync: { status: "failed" },
    });
    const [event] = await events();
    expect(event).toMatchObject({
      status: "failed",
      attempts: 1,
      errorMessage: expect.stringContaining("INSTITUTION_DOWN"),
    });
    expect(event.nextRetryAt!.getTime()).toBeGreaterThanOrEqual(
      before + 2 * 60_000,
    );

    server.plaid.during = undefined;
    await passWaits();
    await server.run();
    expect(await staged()).toEqual(MISSED);
    expect(await server.card()).toMatchObject({
      lastSync: { status: "success", transactionsAdded: 2 },
    });
  });

  it("says nothing wrong when it missed nothing", async () => {
    const server = buildServer();
    server.plaid.missed = [];
    expect(await server.card()).toMatchObject({
      lastSync: { status: "failed" },
    });

    await server.reconnect();

    const card = await server.card();
    expect(card).toMatchObject({
      status: "active",
      lastSync: { status: "success", transactionsAdded: 0 },
    });
    expect(card.errorMessage).toBeUndefined();
    expect(server.plaid.syncs).toBe(1);

    // An entry for each sync without news would hide the last one with some.
    await notify("TRANSACTIONS", "SYNC_UPDATES_AVAILABLE");
    await server.runAll();
    expect(server.plaid.syncs).toBe(2);
    expect((await server.card()).lastSync).toEqual(card.lastSync);
  });

  it("answers the dashboard while a slow sync goes on, and starts no second one", async () => {
    const server = buildServer();
    const bank = gate();
    server.plaid.during = () => bank.opened;
    mockHaste = 10;

    await server.reconnect();

    expect(server.plaid.running).toBe(1);
    expect(await server.card()).toMatchObject({ status: "active" });
    expect(await events()).toMatchObject([{ status: "processing" }]);

    await notify();
    await server.runAll();
    expect(server.plaid.syncs).toBe(1);
    bank.open();
    while ((await events()).some(({ status }) => status !== "completed"))
      await new Promise((resolve) => setTimeout(resolve, 20));
    await server.runAll();
    expect(server.plaid.syncs).toBe(1);
    expect(await staged()).toEqual(MISSED);
  });

  it("is not synced before the accounts its user has chosen are stored", async () => {
    const server = buildServer();
    server.plaid.accounts = ["checking", "savings"];

    await server.refresh();
    await server.run();
    expect(server.plaid.syncs).toBe(0);
    // The sync would have added them as well, but without a suggested mapping.
    await expect(server.reconcile()).resolves.toMatchObject({ addedCount: 1 });
    expect(server.plaid.syncs).toBe(1);
  });
});

describe("a repair that is cut short", () => {
  it.each([
    ["sync", PlaidWebhookEventPostgresModel.prototype, "create"],
    ["status", PlaidItemPostgresModel.prototype, "updateForBinding"],
  ] as const)(
    "loses no transactions when its %s could not be saved",
    async (_what, model, method) => {
      const server = buildServer();
      jest
        .spyOn(model as never, method as never)
        .mockRejectedValueOnce(new Error("connection terminated") as never);

      await expect(server.refresh()).rejects.toThrow("connection terminated");
      // Still offered on the card, so the user can do it again.
      expect(await server.card()).toMatchObject({ status: "requires_reauth" });
      await server.runAll();

      await server.reconnect();
      expect(await staged()).toEqual(MISSED);
      expect(server.plaid.syncs).toBe(1);
    },
  );
});

describe("a bank that did not wait for its user", () => {
  it("is not synced for a status refresh, for LOGIN_REPAIRED or for its accounts", async () => {
    const server = buildServer();
    await db.update(plaidItems).set({ status: "active" });

    await server.reconnect();
    await notify();
    await server.runAll();

    expect(server.plaid.syncs).toBe(0);
  });
});
