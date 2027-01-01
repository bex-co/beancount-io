import "reflect-metadata";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { eq, sql } from "drizzle-orm";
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
import { plaidWebhookEvents } from "@/features/plaid/data/plaid-webhook-event-model/schema";
import { buildServiceLayer, type AppLayers } from "@/foundation/composition";
import { createPlaidWebhookProcessorJob } from "@/scheduler/jobs/plaid-webhook-processor-job";
import { systemIdentity } from "@/server/api/identity";

/**
 * A bank that Plaid only warns about, seven days before its access ends
 * (w31-routine/755), and what ends that warning (758), against PostgreSQL. The services are the shipped ones, as
 * is the job that works on Plaid's notifications; Plaid, the ledger and the
 * authorization decision are not.
 */

jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (token: string) => token,
}));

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
  await db.execute(sql`truncate ${plaidItems} cascade`);
  await db.execute(sql`truncate ${plaidWebhookEvents}`);
  await db.insert(plaidItems).values({
    id: BANK,
    userId: me.userId,
    ledgerRepoId: LEDGER_REPO_ID,
    itemId: `item-${BANK}`,
    accessToken: BANK,
    institutionId: "ins_fixture",
    institutionName: "Example Bank",
    transactionsCursor: "0",
  });
  await new PlaidAccountPostgresModel().create(db, {
    plaidItemId: BANK,
    accountId: "checking",
    accountName: "checking",
    accountType: "depository",
  });
});

const loginRequired = () =>
  Object.assign(new Error("Request failed with status code 400"), {
    isAxiosError: true,
    response: {
      status: 400,
      data: {
        error_code: "ITEM_LOGIN_REQUIRED",
        error_message: "the login details of this item have changed",
      },
    },
  });

/** The server over a Plaid whose bank has the charges in `posted`. */
function buildServer() {
  const plaid = {
    posted: [] as string[],
    /** Runs while Plaid answers a sync, and can refuse it. */
    during: undefined as (() => unknown) | undefined,
    /** What Plaid answers is wrong with the bank, and nothing by default. */
    error: null as { errorCode: string; errorMessage: string } | null,
    syncs: 0,
  };
  const plaidClient = {
    getItem: async () => ({
      institutionId: "ins_fixture",
      error: plaid.error,
    }),
    getAccounts: async () => [
      {
        accountId: "checking",
        name: "checking",
        type: "depository",
        subtype: null,
        mask: null,
        currency: "USD",
      },
    ],
    transactionsSync: async (_token: string, cursor: string) => {
      plaid.syncs += 1;
      await plaid.during?.();
      return {
        added: plaid.posted.slice(Number(cursor)).map((transactionId) => ({
          transactionId,
          accountId: "checking",
          amount: 12.5,
          date: "2026-12-30",
          name: "Example Grocer",
          merchantName: null,
          category: null,
          isPending: false,
          pendingTransactionId: null,
        })),
        modified: [],
        removed: [],
        nextCursor: String(plaid.posted.length),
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
  const { task } = createPlaidWebhookProcessorJob(layers, config);
  let received = 0;

  return {
    plaid,
    /** One of Plaid's notifications, and the run of the job that works on it. */
    async notified(
      webhookType: "ITEM" | "TRANSACTIONS",
      webhookCode: string,
      payload: object = {},
    ) {
      await db.insert(plaidWebhookEvents).values({
        id: `event-${(received += 1)}`,
        webhookType,
        webhookCode,
        itemId: `item-${BANK}`,
        rawBody: JSON.stringify(payload),
      });
      // Asked about an error it has just reported, Plaid names it again.
      if (["ERROR", "ITEM_LOGIN_REQUIRED"].includes(webhookCode))
        plaid.error = {
          errorCode: "ITEM_LOGIN_REQUIRED",
          errorMessage: "fixture",
        };
      await task();
      plaid.error = null;
    },
    /** A charge that the bank has posted, and Plaid's word of it. */
    async posts(charge: string) {
      plaid.posted.push(charge);
      await this.notified("TRANSACTIONS", "SYNC_UPDATES_AVAILABLE");
    },
    refresh: () => plaidItem.refreshItemStatus(me, BANK, LEDGER_ID),
    /** What the dashboard asks for when the user is through Plaid's window. */
    reconcile: (dryRun = false) =>
      plaidItem.reconcileItemAccounts(me, BANK, LEDGER_ID, dryRun),
    /** The dashboard's Reconnect, once the user is through that window. */
    async reconnect() {
      await this.refresh();
      await this.reconcile();
    },
    /** The bank as its card on Manage Banks shows it. */
    card: async () => (await plaidItem.getItems(me, LEDGER_ID))[0],
  };
}

const staged = async () =>
  (
    await db
      .select({ id: plaidTransactions.transactionId })
      .from(plaidTransactions)
  )
    .map(({ id }) => id)
    .sort();

// The payloads of Plaid's documentation, with its name for the day in each.
const WARNINGS = [
  [
    "PENDING_DISCONNECT",
    {
      reason: "INSTITUTION_MIGRATION",
      disconnect_time: "2027-01-07T13:25:17.766Z",
    },
  ],
  [
    "PENDING_EXPIRATION",
    { consent_expiration_time: "2027-01-07T13:25:17.766Z" },
  ],
] as const;
const WARNING = WARNINGS[0];

const inDays = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
/** Plaid's warnings that the user's consent ends, and that the bank moves. */
const consentWarning = (days: number) =>
  [
    "PENDING_DISCONNECT",
    { reason: "INSTITUTION_TOKEN_EXPIRATION", disconnect_time: inDays(days) },
  ] as const;
const moveWarning = (days: number) =>
  [
    "PENDING_DISCONNECT",
    { reason: "INSTITUTION_MIGRATION", disconnect_time: inDays(days) },
  ] as const;
const LOGIN_REQUIRED = {
  error: { error_code: "ITEM_LOGIN_REQUIRED", error_message: "fixture" },
};

type Server = ReturnType<typeof buildServer>;
const expectHealthy = (card: Awaited<ReturnType<Server["card"]>>) => {
  expect(card.status).toBe("active");
  expect(card.errorCode).toBeUndefined();
  expect(card.errorMessage).toBeUndefined();
};

describe.each(WARNINGS)("a bank after %s", (code, payload) => {
  it("goes on syncing and asks for the sign-in, until Plaid refuses it", async () => {
    const server = buildServer();
    await server.notified("ITEM", code, payload);

    const warned = {
      status: "active",
      errorCode: code,
      errorMessage: expect.stringMatching(/still syncs.*2027-01-07/),
    };
    expect(await server.card()).toMatchObject(warned);

    await server.posts("charge-1");
    await server.posts("charge-2");
    expect(await staged()).toEqual(["charge-1", "charge-2"]);
    expect(await server.card()).toMatchObject({
      ...warned,
      lastSync: { status: "success", transactionsAdded: 1 },
    });

    server.plaid.during = () => {
      throw loginRequired();
    };
    await server.posts("charge-3");
    expect(await server.card()).toMatchObject({
      status: "requires_reauth",
      errorCode: "ITEM_LOGIN_REQUIRED",
      errorMessage: "the login details of this item have changed",
    });
    await server.posts("charge-4");
    expect(server.plaid.syncs).toBe(3);
  });
});

describe("a warning", () => {
  it("that comes while the bank is being synced is kept", async () => {
    const server = buildServer();
    server.plaid.posted = ["charge-1"];
    let warned: Promise<void> | undefined;
    server.plaid.during = () =>
      (warned ??= server.notified("ITEM", ...WARNING));

    await server.posts("charge-2");

    expect(await staged()).toEqual(["charge-1", "charge-2"]);
    expect(await server.card()).toMatchObject({
      status: "active",
      errorCode: WARNING[0],
    });
  });

  it("without a day, or with one that is none, still says that the access ends", async () => {
    const server = buildServer();
    for (const payload of [{}, { disconnect_time: "soon" }]) {
      await db.update(plaidItems).set({ errorCode: null, errorMessage: null });
      await server.notified("ITEM", WARNING[0], payload);
      expect(await server.card()).toMatchObject({
        status: "active",
        errorMessage: expect.stringContaining("its access ends soon"),
      });
    }
  });

  it("changes nothing for a bank whose sign-in has failed already", async () => {
    const server = buildServer();
    await server.notified("ITEM", "ERROR", {
      error: { error_code: "ITEM_LOGIN_REQUIRED", error_message: "fixture" },
    });
    await server.notified("ITEM", ...WARNING);

    expect(await server.card()).toMatchObject({
      status: "requires_reauth",
      errorCode: "ITEM_LOGIN_REQUIRED",
      errorMessage: "fixture",
    });
  });

  it("stays after a status refresh and a preview, and goes once the user is through Plaid's window", async () => {
    const server = buildServer();
    await server.notified("ITEM", ...WARNING);

    // Plaid reports no error for such a bank, whoever asks.
    expect(await server.refresh()).toMatchObject({ errorCode: WARNING[0] });
    await server.reconcile(true);
    expect(await server.card()).toMatchObject({ errorCode: WARNING[0] });

    await server.reconcile();
    const card = await server.card();
    expect(card).toMatchObject({ status: "active" });
    expect(card.errorCode).toBeUndefined();
    expect(card.errorMessage).toBeUndefined();
  });

  it("stays when Plaid says that the sign-in was repaired", async () => {
    const server = buildServer();
    await server.notified("ITEM", ...consentWarning(6));
    const warned = await server.card();
    await server.notified("ITEM", "LOGIN_REPAIRED");

    expect(await server.card()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
      errorMessage: warned.errorMessage,
    });
  });
});

describe("a warned bank whose sign-in fails before the day", () => {
  const REPAIRS = [
    [
      "LOGIN_REPAIRED",
      (server: Server) => server.notified("ITEM", "LOGIN_REPAIRED"),
    ],
    ["a status refresh", (server: Server) => server.refresh()],
  ] as const;

  it.each(REPAIRS)("is warned again after %s", async (_how, repair) => {
    const server = buildServer();
    for (const [code, payload] of [
      consentWarning(6),
      moveWarning(5),
      ["PENDING_EXPIRATION", { consent_expiration_time: inDays(4) }],
    ] as const) {
      await server.notified("ITEM", code, payload);
      const { errorCode, errorMessage } = await server.card();
      expect(errorCode).toBe(code);

      await server.notified("ITEM", "ERROR", LOGIN_REQUIRED);
      expect(await server.card()).toMatchObject({
        status: "requires_reauth",
        errorCode: "ITEM_LOGIN_REQUIRED",
        errorMessage: "fixture",
      });
      await repair(server);

      expect(await server.card()).toMatchObject({
        status: "active",
        errorCode,
        errorMessage,
      });
      await server.reconnect();
    }
  });

  it("is warned again when a sync found that out", async () => {
    const server = buildServer();
    await server.notified("ITEM", ...consentWarning(6));
    server.plaid.during = () => {
      throw loginRequired();
    };
    await server.posts("charge-1");
    expect(await server.card()).toMatchObject({ status: "requires_reauth" });
    server.plaid.during = undefined;

    await server.notified("ITEM", "LOGIN_REPAIRED");
    await server.posts("charge-2");

    expect(await server.card()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
    });
    expect(await staged()).toEqual(["charge-1", "charge-2"]);
  });

  it("is warned once it is repaired when the warning came meanwhile", async () => {
    const server = buildServer();
    await server.notified("ITEM", "ERROR", LOGIN_REQUIRED);
    await server.notified("ITEM", ...consentWarning(6));
    await server.notified("ITEM", "LOGIN_REPAIRED");

    expect(await server.card()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
      errorMessage: expect.stringContaining(inDays(6).slice(0, 10)),
    });
  });

  it("is rid of the warning once its user was in Plaid's window", async () => {
    const server = buildServer();
    await server.notified("ITEM", ...consentWarning(6));
    await server.notified("ITEM", "ERROR", LOGIN_REQUIRED);

    await server.reconnect();
    expectHealthy(await server.card());

    // That renewed the access, so a later failure does not bring it back.
    await server.notified("ITEM", "ERROR", LOGIN_REQUIRED);
    await server.notified("ITEM", "LOGIN_REPAIRED");
    expectHealthy(await server.card());
  });

  it("is rid of it when the repair comes after the day", async () => {
    const server = buildServer();
    await server.notified("ITEM", ...consentWarning(-1));
    await server.notified("ITEM", "ERROR", LOGIN_REQUIRED);
    await server.notified("ITEM", "LOGIN_REPAIRED");
    expectHealthy(await server.card());
  });

  it("takes seven days from a warning that names no day", async () => {
    const server = buildServer();
    const failsAndRecovers = async () => {
      await server.notified("ITEM", "ERROR", LOGIN_REQUIRED);
      await server.notified("ITEM", "LOGIN_REPAIRED");
      return server.card();
    };
    await server.notified("ITEM", "PENDING_DISCONNECT", {
      reason: "INSTITUTION_TOKEN_EXPIRATION",
    });
    const cameIn = (days: number) =>
      db
        .update(plaidWebhookEvents)
        .set({ createdAt: new Date(inDays(-days)) })
        .where(eq(plaidWebhookEvents.webhookCode, "PENDING_DISCONNECT"));

    await cameIn(6.9);
    expect(await failsAndRecovers()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
      errorMessage: expect.stringContaining("its access ends soon"),
    });
    await cameIn(7.1);
    expectHealthy(await failsAndRecovers());
  });
});

describe("a change of how long the access lasts, made at the bank", () => {
  const changed = (consent_expiration_time: unknown) =>
    ["ITEM", "CONSENT_UPDATED", { consent_expiration_time }] as const;

  it.each([
    ["has no end any more", null],
    ["ends in more than seven days", inDays(7.1)],
  ])("removes the warning when it %s", async (_what, endsAt) => {
    const server = buildServer();
    await server.notified("ITEM", ...consentWarning(6));
    await server.notified(...changed(endsAt));
    expectHealthy(await server.card());

    // Nor does a repair bring it back.
    await server.notified("ITEM", "ERROR", LOGIN_REQUIRED);
    await server.notified("ITEM", "LOGIN_REPAIRED");
    expectHealthy(await server.card());
  });

  it("warns of a nearer end, with its day, and survives a repair too", async () => {
    const server = buildServer();
    const warnedFor = (days: number) => ({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
      errorMessage: expect.stringContaining(inDays(days).slice(0, 10)),
    });
    await server.notified(...changed(inDays(6.9)));
    expect(await server.card()).toMatchObject(warnedFor(6.9));

    await server.notified("ITEM", ...consentWarning(5));
    await server.notified(...changed(inDays(3)));
    expect(await server.card()).toMatchObject(warnedFor(3));

    await server.notified("ITEM", "ERROR", LOGIN_REQUIRED);
    await server.notified("ITEM", "LOGIN_REPAIRED");
    expect(await server.card()).toMatchObject(warnedFor(3));

    await server.notified(...changed(null));
    expectHealthy(await server.card());
  });

  it("changes nothing when it names no time that can be read", async () => {
    const server = buildServer();
    for (const unreadable of [undefined, "", "later", 7])
      await server.notified(...changed(unreadable));
    expectHealthy(await server.card());

    await server.notified("ITEM", ...consentWarning(6));
    const warned = await server.card();
    for (const unreadable of [undefined, "", "later", 7])
      await server.notified(...changed(unreadable));
    expect(await server.card()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
      errorMessage: warned.errorMessage,
    });
  });

  it("leaves the warning that the bank moves to another connection", async () => {
    const server = buildServer();
    await server.notified("ITEM", ...moveWarning(5));
    const warned = await server.card();

    await server.notified(...changed(inDays(6)));
    expect(await server.card()).toMatchObject({
      errorMessage: warned.errorMessage,
    });
    await server.notified(...changed(null));
    expect(await server.card()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
      errorMessage: warned.errorMessage,
    });
  });

  it("leaves a warning whose own notification is gone", async () => {
    const server = buildServer();
    await server.notified("ITEM", ...consentWarning(6));
    await db.delete(plaidWebhookEvents);

    await server.notified(...changed(null));
    await server.notified("ITEM", "LOGIN_REPAIRED");

    expect(await server.card()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
    });
  });

  it("leaves a failed sign-in, and counts once that is repaired", async () => {
    const server = buildServer();
    await server.notified("ITEM", ...consentWarning(6));
    await server.notified("ITEM", "ERROR", LOGIN_REQUIRED);
    await server.notified(...changed(inDays(180)));
    expect(await server.card()).toMatchObject({
      status: "requires_reauth",
      errorCode: "ITEM_LOGIN_REQUIRED",
      errorMessage: "fixture",
    });

    await server.notified("ITEM", "LOGIN_REPAIRED");
    expectHealthy(await server.card());
  });
});

describe("a bank that waits for its user since a warning to an earlier version", () => {
  // That version saved the warning as a failed sign-in, without Plaid's code.
  beforeEach(() => db.update(plaidItems).set({ status: "requires_reauth" }));

  it("is synced at the next notification, with all that it missed", async () => {
    const server = buildServer();
    server.plaid.posted = ["charge-1"];

    await server.posts("charge-2");

    expect(await staged()).toEqual(["charge-1", "charge-2"]);
    expect(await server.card()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
      errorMessage: expect.stringContaining("still syncs"),
    });
  });

  it("is asked for once when its access has ended meanwhile", async () => {
    const server = buildServer();
    server.plaid.during = () => {
      throw loginRequired();
    };

    await server.posts("charge-1");
    await server.posts("charge-2");

    expect(server.plaid.syncs).toBe(1);
    expect(await server.card()).toMatchObject({
      status: "requires_reauth",
      errorCode: "ITEM_LOGIN_REQUIRED",
    });
  });

  it.each([
    ["ERROR", { error: { error_code: "ITEM_LOGIN_REQUIRED" } }],
    ["ITEM_LOGIN_REQUIRED", {}],
  ])("is not one that Plaid reported with %s", async (code, payload) => {
    const server = buildServer();
    await db.update(plaidItems).set({ status: "active" });
    await server.notified("ITEM", code, payload);

    await server.posts("charge-1");

    expect(server.plaid.syncs).toBe(0);
    expect(await server.card()).toMatchObject({ status: "requires_reauth" });
  });
});
