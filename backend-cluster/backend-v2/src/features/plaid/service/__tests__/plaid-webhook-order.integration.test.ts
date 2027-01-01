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
import { plaidAccounts } from "@/features/plaid/data/plaid-account-model/schema";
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
 * In which order Plaid's notifications about one bank count (w31-routine/754),
 * against PostgreSQL. The services are the shipped ones, as is the job that
 * works on the notifications; Plaid, the ledger and the authorization decision
 * are not.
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
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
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

afterEach(() => jest.restoreAllMocks());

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
  for (const accountId of ["checking", "savings"])
    await new PlaidAccountPostgresModel().create(db, {
      plaidItemId: BANK,
      accountId,
      accountName: accountId,
      accountType: "depository",
    });
});

/** Plaid's refusal of a request, as its SDK throws it. */
const refusal = (error_type: string, error_code: string, status = 400) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data: { error_type, error_code, error_message: "x" } },
  });

/** The server over a ledger service and a Plaid that can be down. */
function buildServer() {
  const state = {
    ledgerDown: false,
    syncs: 0,
    /** Runs while Plaid answers a sync. */
    during: undefined as (() => unknown) | undefined,
    /** Runs while Plaid answers how the bank is, or which accounts it has. */
    whileAsked: undefined as (() => unknown) | undefined,
    /** What Plaid answers is wrong with the bank, whose syncs it then refuses. */
    bankError: null as string | null,
    /** Set while Plaid cannot be asked. */
    plaidDown: undefined as Error | undefined,
    /** How often Plaid was asked how the bank is. */
    asked: 0,
    /** Plaid's refusal of every sync, of which it says nothing when asked how the
     * bank is. */
    syncRefusal: undefined as Error | undefined,
    /** The transactions that the next sync brings. */
    added: [] as object[],
    /** Plaid's refusal to open its window for a new sign-in. */
    noWindow: undefined as Error | undefined,
    /** Whether Plaid was asked to offer the accounts in that window. */
    offersAccounts: undefined as boolean | undefined,
  };
  const plaidClient = {
    createUpdateModeLinkToken: async (
      _userId: string,
      _accessToken: string,
      options: { accountSelectionEnabled: boolean },
    ) => {
      if (state.noWindow) throw state.noWindow;
      state.offersAccounts = options.accountSelectionEnabled;
      return "link-token";
    },
    getItem: async () => {
      state.asked += 1;
      if (state.plaidDown) throw state.plaidDown;
      const error = state.bankError && {
        errorCode: state.bankError,
        errorMessage: "as Plaid says now",
      };
      await state.whileAsked?.();
      return { institutionId: "ins_fixture", error };
    },
    getAccounts: async () => {
      if (state.bankError) throw refusal("ITEM_ERROR", state.bankError);
      await state.whileAsked?.();
      return ["checking", "savings"].map((accountId) => ({
        accountId,
        name: accountId,
        type: "depository",
        subtype: null,
        mask: null,
        currency: "USD",
      }));
    },
    transactionsSync: async () => {
      state.syncs += 1;
      if (state.plaidDown) throw state.plaidDown;
      if (state.bankError) throw refusal("ITEM_ERROR", state.bankError);
      if (state.syncRefusal) throw state.syncRefusal;
      await state.during?.();
      return {
        added: state.added,
        modified: [],
        removed: [],
        nextCursor: "1",
        hasMore: false,
      };
    },
    removeItem: async () => {},
  };
  const ledger = async () => {
    if (state.ledgerDown) throw new Error("connect ECONNREFUSED");
    return LEDGER;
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
          ledgers: { getLedger: ledger },
          admin: { getLedgerByRepoId: ledger },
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
  const { plaidItem, plaidSync } = layers.services;
  const { task } = createPlaidWebhookProcessorJob(layers, config);

  return {
    state,
    /** One run of the job that works on the stored notifications. */
    run: task,
    /** Runs of it with the ledger service down. */
    async runInOutage(runs = 1) {
      state.ledgerDown = true;
      for (let i = 0; i < runs; i += 1) {
        await passWaits();
        await task();
      }
      state.ledgerDown = false;
    },
    /** Runs of it until nothing waits any more, however long that takes. */
    async runAll() {
      for (let i = 0; i < 6; i += 1) {
        await passWaits();
        await task();
      }
    },
    sync: (dryRun = false) =>
      plaidSync.syncItemTransactions(me, BANK, "manual", LEDGER_ID, dryRun),
    unlink: () => plaidItem.unlinkItem(me, BANK, LEDGER_ID),
    refresh: () => plaidItem.refreshItemStatus(me, BANK, LEDGER_ID),
    /** What Reconnect asks for first. */
    reconnect: () => plaidItem.createUpdateModeLinkToken(me, BANK, LEDGER_ID),
    /** What the dashboard asks for when the user is through Plaid's window. */
    reconcile: () => plaidItem.reconcileItemAccounts(me, BANK, LEDGER_ID),
  };
}

const LOGIN_REQUIRED = {
  error: { error_code: "ITEM_LOGIN_REQUIRED", error_message: "fixture" },
};
const PAYLOADS: Record<string, object> = {
  ERROR: LOGIN_REQUIRED,
  PENDING_DISCONNECT: { disconnect_time: "2027-01-07T13:25:17.766Z" },
  CONSENT_UPDATED: { consent_expiration_time: null },
  USER_ACCOUNT_REVOKED: { account_id: "savings" },
};
type EventFields = Partial<typeof plaidWebhookEvents.$inferInsert>;

/** A notification of Plaid's as the receiver stores it, by default just now. */
const receive = (code: string, fields: EventFields = {}) =>
  db.insert(plaidWebhookEvents).values({
    id: `event-${code}`,
    webhookType: "ITEM",
    webhookCode: code,
    itemId: `item-${BANK}`,
    rawBody: JSON.stringify(PAYLOADS[code] ?? {}),
    ...fields,
  });

/** Lets the wait before every next attempt pass. */
const passWaits = () =>
  db
    .update(plaidWebhookEvents)
    .set({ nextRetryAt: new Date(Date.now() - 1000) })
    .where(sql`${plaidWebhookEvents.nextRetryAt} is not null`);

const ago = (ms: number) => new Date(Date.now() - ms);

const endsIn = (ms: number) => ({
  rawBody: JSON.stringify({ disconnect_time: ago(-ms).toISOString() }),
});

const event = async (code: string) => {
  const [row] = await db
    .select()
    .from(plaidWebhookEvents)
    .where(eq(plaidWebhookEvents.id, `event-${code}`));
  return row;
};
const bank = async () => (await db.select().from(plaidItems))[0];
const accounts = async () =>
  (await db.select().from(plaidAccounts)).map(({ accountId }) => accountId);

const HEALTHY = { status: "active", errorCode: null, errorMessage: null };
const NEEDS_SIGN_IN = {
  status: "requires_reauth",
  errorCode: "ITEM_LOGIN_REQUIRED",
} as const;

describe("a notification that is tried again after a later one came in", () => {
  it.each(["ERROR", "ITEM_LOGIN_REQUIRED"])(
    "%s does not undo the repair",
    async (code) => {
      const server = buildServer();
      await receive(code);
      await server.runInOutage();
      await receive("LOGIN_REPAIRED");

      await server.run();
      await server.runAll();

      expect(await bank()).toMatchObject(HEALTHY);
      await expect(server.sync()).resolves.toMatchObject({ success: true });
    },
  );

  it("LOGIN_REPAIRED does not hide the error that followed it", async () => {
    const server = buildServer();
    await receive("LOGIN_REPAIRED");
    await server.runInOutage();
    await receive("ERROR");
    server.state.bankError = "ITEM_LOGIN_REQUIRED";

    await server.run();
    await server.runAll();

    expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
  });

  it("LOGIN_REPAIRED does not cost the warning that followed it", async () => {
    const server = buildServer();
    await db.update(plaidItems).set(NEEDS_SIGN_IN);
    await receive("LOGIN_REPAIRED");
    await server.runInOutage();
    await receive("PENDING_DISCONNECT");

    await server.run();
    await server.runAll();

    expect(await bank()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
    });
  });

  it("CONSENT_UPDATED does not end the warning that followed it", async () => {
    const server = buildServer();
    await receive("CONSENT_UPDATED");
    await server.runInOutage();
    await receive("PENDING_DISCONNECT");

    await server.run();
    await server.runAll();

    expect(await bank()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
    });
  });

  it("holds the later one up only until it has used its attempts", async () => {
    const server = buildServer();
    await db.update(plaidItems).set(NEEDS_SIGN_IN);
    await receive("ERROR");
    await server.runInOutage(4);
    await receive("LOGIN_REPAIRED");

    await server.run();
    expect(await event("LOGIN_REPAIRED")).toMatchObject({ status: "pending" });

    await server.runInOutage();
    expect(await event("ERROR")).toMatchObject({
      status: "failed",
      attempts: 5,
    });
    await server.run();
    expect(await event("LOGIN_REPAIRED")).toMatchObject({
      status: "completed",
    });
    expect(await bank()).toMatchObject(HEALTHY);
  });

  it("keeps its place when a restart cut it off, for a day", async () => {
    const server = buildServer();
    const cutOff = (ms: number) => ({
      status: "processing",
      createdAt: ago(ms),
      updatedAt: ago(ms),
    });
    await receive("ERROR", cutOff(10 * MINUTE));
    await receive("LOGIN_REPAIRED");

    await server.run();
    expect(await event("LOGIN_REPAIRED")).toMatchObject({ status: "pending" });
    // No processor can be working on it any more, and none takes it up.
    await db
      .update(plaidWebhookEvents)
      .set(cutOff(DAY + MINUTE))
      .where(eq(plaidWebhookEvents.id, "event-ERROR"));
    await server.run();

    expect(await event("ERROR")).toMatchObject({ status: "failed" });
    expect(await event("LOGIN_REPAIRED")).toMatchObject({
      status: "completed",
    });
    expect(await bank()).toMatchObject(HEALTHY);
  });

  it("is not overtaken by another processor either", async () => {
    await receive("ERROR");
    await receive("LOGIN_REPAIRED");
    const events = new PlaidWebhookEventPostgresModel();

    expect(await events.markAsProcessing(db, "event-LOGIN_REPAIRED")).toBe(
      false,
    );
    expect(await events.markAsProcessing(db, "event-ERROR")).toBe(true);
    expect(await events.markAsProcessing(db, "event-LOGIN_REPAIRED")).toBe(
      false,
    );
    await events.markAsCompleted(db, "event-ERROR");
    expect(await events.markAsProcessing(db, "event-LOGIN_REPAIRED")).toBe(
      true,
    );
  });
});

// Plaid sends LOGIN_REPAIRED only for a sign-in outside this app's window.
describe("a repair that the user makes in Plaid's window", () => {
  const WAYS = [
    ["Reconnect", ["refresh", "reconcile"]],
    ["a status refresh", ["refresh"]],
    ["Manage accounts", ["reconcile"]],
  ] as const;

  it.each(WAYS)(
    "%s is not undone by an error from before it",
    async (_way, steps) => {
      const server = buildServer();
      await receive("ERROR");
      await receive("ITEM_LOGIN_REQUIRED", { status: "failed", attempts: 2 });

      for (const step of steps) await server[step]();
      await server.runAll();

      expect(await bank()).toMatchObject(HEALTHY);
    },
  );

  it("is not undone by an error that was being worked on, and failed", async () => {
    const server = buildServer();
    await receive("ERROR");
    const events = new PlaidWebhookEventPostgresModel();
    await events.markAsProcessing(db, "event-ERROR");

    await server.refresh();
    await events.markAsFailed(db, "event-ERROR", new Error("fixture"));
    await server.runAll();

    expect(await bank()).toMatchObject(HEALTHY);
  });

  it.each(WAYS)("%s leaves an error from after it", async (_way, steps) => {
    const server = buildServer();
    for (const step of steps) await server[step]();
    await receive("ERROR");
    server.state.bankError = "ITEM_LOGIN_REQUIRED";
    await server.runAll();

    expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
  });

  it.each(["refresh", "reconcile"] as const)(
    "leaves an error that comes in while Plaid answers the %s",
    async (step) => {
      const server = buildServer();
      server.state.whileAsked = () => receive("ERROR");

      await server[step]();
      server.state.whileAsked = undefined;
      server.state.bankError = "ITEM_LOGIN_REQUIRED";
      await server.runAll();

      expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
    },
  );

  it("ends a warning from before it, which a status refresh alone does not", async () => {
    const server = buildServer();
    await receive("PENDING_DISCONNECT");
    await server.refresh();
    await server.runAll();
    expect(await bank()).toMatchObject({ errorCode: "PENDING_DISCONNECT" });

    await receive("PENDING_DISCONNECT", { id: "event-again" });
    await server.refresh();
    await server.reconcile();
    await server.runAll();
    expect(await bank()).toMatchObject(HEALTHY);
  });
});

describe("a change of the consent that still waits when the user reconnects", () => {
  const soon = JSON.stringify({
    consent_expiration_time: new Date(Date.now() + 2 * DAY).toISOString(),
  });

  it("is over, as the window renewed the access", async () => {
    const server = buildServer();
    await receive("CONSENT_UPDATED", { rawBody: soon });
    await server.runInOutage();
    await server.refresh();
    await server.reconcile();

    await server.runAll();

    expect(await bank()).toMatchObject(HEALTHY);
  });

  it("counts when it comes in later", async () => {
    const server = buildServer();
    await server.refresh();
    server.state.whileAsked = () =>
      receive("CONSENT_UPDATED", { rawBody: soon });
    await server.reconcile();
    server.state.whileAsked = undefined;

    await server.runAll();

    expect(await bank()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
    });
  });
});

it("a sync that is under way when an error comes in does not hide it", async () => {
  const server = buildServer();
  await receive("ERROR");
  server.state.during = () => {
    server.state.bankError = "ITEM_LOGIN_REQUIRED";
    return server.run();
  };

  await server.sync();

  expect(await bank()).toMatchObject({
    ...NEEDS_SIGN_IN,
    transactionsCursor: "1",
  });
});

// Plaid repeats a delivery for up to 24 hours, so its word can be an old one.
describe("an error that Plaid reports", () => {
  const ERRORS = ["ERROR", "ITEM_LOGIN_REQUIRED"];
  const SAYS_ERROR = {
    status: "requires_reauth",
    errorCode: "ITEM_LOGIN_REQUIRED",
    errorMessage: "as Plaid says now",
  };
  const DOWN = refusal("API_ERROR", "INTERNAL_SERVER_ERROR", 500);

  it.each(ERRORS)(
    "%s leaves the bank active that was repaired before it came in",
    async (code) => {
      const server = buildServer();
      await db.update(plaidItems).set(NEEDS_SIGN_IN);
      await receive("LOGIN_REPAIRED");
      await server.runAll();
      await receive(code);

      await server.run();

      expect(await bank()).toMatchObject(HEALTHY);
      expect(await event(code)).toMatchObject({ status: "completed" });
      await expect(server.sync()).resolves.toMatchObject({ success: true });
      await server.runAll();
      expect(await bank()).toMatchObject(HEALTHY);
      expect(server.state.asked).toBe(1);
    },
  );

  it.each(ERRORS)("%s asks for the sign-in when Plaid does", async (code) => {
    const server = buildServer();
    server.state.bankError = "ITEM_LOGIN_REQUIRED";
    await receive(code);

    await server.runAll();

    expect(await bank()).toMatchObject(SAYS_ERROR);
    expect(server.state.asked).toBe(1);
  });

  it("counts when Plaid refuses the question with it", async () => {
    const server = buildServer();
    server.state.plaidDown = refusal("ITEM_ERROR", "ITEM_NOT_FOUND");
    await receive("ERROR");

    await server.run();

    expect(await bank()).toMatchObject({
      status: "disabled",
      errorCode: "ITEM_NOT_FOUND",
    });
  });

  it("ends the wait of a bank that Plaid finds healthy, which is then synced", async () => {
    const server = buildServer();
    await db.update(plaidItems).set(NEEDS_SIGN_IN);
    await receive("ERROR");

    await server.runAll();

    expect(await bank()).toMatchObject({ ...HEALTHY, transactionsCursor: "1" });
    expect(server.state.syncs).toBe(1);
  });

  it("leaves the warning of a bank that Plaid finds healthy", async () => {
    const server = buildServer();
    await receive("PENDING_DISCONNECT");
    await server.run();
    await receive("ERROR");
    await server.runAll();

    expect(await bank()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
    });
  });

  // Plaid's pages do not say that its answer cannot be older than its message.
  it("counts in the end when Plaid's first answer did not know of it yet", async () => {
    const server = buildServer();
    await receive("ERROR");
    await server.run();
    expect(await bank()).toMatchObject(HEALTHY);

    server.state.bankError = "ITEM_LOGIN_REQUIRED";
    await server.runAll();

    expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
    expect(server.state.asked).toBe(1);
  });

  it("does not undo a repair that the user makes while Plaid answers", async () => {
    const server = buildServer();
    await db.update(plaidItems).set(NEEDS_SIGN_IN);
    await receive("ERROR");
    server.state.bankError = "ITEM_LOGIN_REQUIRED";
    server.state.whileAsked = async () => {
      server.state.whileAsked = undefined;
      server.state.bankError = null;
      await server.refresh();
      await server.reconcile();
    };

    await server.runAll();

    expect(await bank()).toMatchObject(HEALTHY);
  });

  it("asks nothing for the other notifications", async () => {
    const server = buildServer();
    for (const code of [
      "LOGIN_REPAIRED",
      "PENDING_DISCONNECT",
      "CONSENT_UPDATED",
      "NEW_ACCOUNTS_AVAILABLE",
      "USER_ACCOUNT_REVOKED",
    ])
      await receive(code);
    await receive("SYNC_UPDATES_AVAILABLE", { webhookType: "TRANSACTIONS" });

    await server.runAll();

    const open = (await db.select().from(plaidWebhookEvents)).filter(
      ({ status }) => status !== "completed",
    );
    expect(open).toEqual([]);
    expect(server.state.asked).toBe(0);
  });

  describe("while Plaid cannot be asked", () => {
    it.each([
      ["a failure of Plaid's", DOWN, "INTERNAL_SERVER_ERROR"],
      [
        "its rate limit",
        refusal("RATE_LIMIT_EXCEEDED", "ITEM_GET_LIMIT", 429),
        "ITEM_GET_LIMIT",
      ],
      [
        "keys of ours that are not the token's",
        refusal("INVALID_INPUT", "INVALID_ACCESS_TOKEN"),
        "INVALID_ACCESS_TOKEN",
      ],
      [
        "no answer",
        Object.assign(new Error("timeout of 5000ms exceeded"), {
          isAxiosError: true,
        }),
        "timeout of 5000ms exceeded",
      ],
    ])("is tried again and changes nothing: %s", async (_what, down, why) => {
      const server = buildServer();
      server.state.plaidDown = down;
      await receive("ERROR");
      const before = Date.now();

      await server.run();

      expect(await bank()).toMatchObject(HEALTHY);
      const waiting = await event("ERROR");
      expect(waiting).toMatchObject({
        status: "failed",
        attempts: 1,
        errorMessage: expect.stringContaining(why),
      });
      const wait = waiting.nextRetryAt!.getTime() - before;
      expect(wait).toBeGreaterThanOrEqual(2 * MINUTE);
      expect(wait).toBeLessThan(3 * MINUTE);

      server.state.plaidDown = undefined;
      server.state.bankError = "ITEM_LOGIN_REQUIRED";
      await server.runAll();
      expect(await bank()).toMatchObject(SAYS_ERROR);
      expect(server.state.asked).toBe(2);
    });

    it("is tried until Plaid answers, at least once a day", async () => {
      const server = buildServer();
      server.state.plaidDown = DOWN;
      await receive("ERROR");
      for (let i = 0; i < 14; i += 1) {
        await passWaits();
        await server.run();
      }

      const waiting = await event("ERROR");
      expect(waiting).toMatchObject({ status: "failed", attempts: 14 });
      const wait = waiting.nextRetryAt!.getTime() - Date.now();
      expect(wait).toBeGreaterThan(DAY - MINUTE);
      expect(wait).toBeLessThanOrEqual(DAY);
      expect(await bank()).toMatchObject(HEALTHY);

      // Any other failure still counts towards the last attempt.
      await server.runInOutage(4);
      server.state.plaidDown = undefined;
      server.state.bankError = "ITEM_LOGIN_REQUIRED";
      await server.runAll();
      expect(await bank()).toMatchObject(SAYS_ERROR);
    });

    it("is tried until this server can read the bank's token again", async () => {
      const server = buildServer();
      server.state.bankError = "ITEM_LOGIN_REQUIRED";
      const unreadable = jest
        .spyOn(
          jest.requireMock<{ decryptToken: (token: string) => string }>(
            "@/features/plaid/utils/encryption",
          ),
          "decryptToken",
        )
        .mockImplementation(() => {
          throw new Error("bad decrypt");
        });
      await receive("ERROR");
      await server.runAll();
      expect(await event("ERROR")).toMatchObject({ status: "failed" });
      expect(await bank()).toMatchObject(HEALTHY);

      unreadable.mockRestore();
      await server.runAll();
      expect(await bank()).toMatchObject(SAYS_ERROR);
    });
  });

  it.each([
    ["came in before Plaid answered", ["ERROR", "LOGIN_REPAIRED"]],
    ["comes in after it was applied", ["LOGIN_REPAIRED"]],
  ])(
    "outlasts an old repair that %s, however long Plaid is down",
    async (_when, codes) => {
      const server = buildServer();
      server.state.bankError = "ITEM_LOGIN_REQUIRED";
      if (!codes.includes("ERROR"))
        await db.update(plaidItems).set(NEEDS_SIGN_IN);
      for (const code of codes) await receive(code);
      await server.run();
      server.state.plaidDown = DOWN;
      await server.runAll();
      await server.runAll();

      server.state.plaidDown = undefined;
      await server.runAll();

      expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
    },
  );
});

describe("a notification that takes access away", () => {
  it("waits for no other, and holds none up", async () => {
    const server = buildServer();
    await receive("ERROR");
    await server.runInOutage();
    await receive("USER_ACCOUNT_REVOKED");
    await server.run();
    expect(await accounts()).toEqual(["checking"]);

    await db.delete(plaidWebhookEvents);
    await receive("USER_ACCOUNT_REVOKED");
    await server.runInOutage();
    await receive("ERROR");
    server.state.bankError = "ITEM_LOGIN_REQUIRED";
    await server.run();
    expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
  });

  it("is applied however much later, whatever came in since", async () => {
    const server = buildServer();
    await receive("USER_ACCOUNT_REVOKED");
    await server.runInOutage();
    await receive("LOGIN_REPAIRED");
    await server.run();
    await server.refresh();
    await server.reconcile();

    await server.runAll();

    expect(await accounts()).toEqual(["checking"]);
  });

  it("is never given up, and is tried at least once a day", async () => {
    const server = buildServer();
    await receive("USER_PERMISSION_REVOKED");
    await server.runInOutage(14);

    const waiting = await event("USER_PERMISSION_REVOKED");
    expect(waiting).toMatchObject({ status: "failed", attempts: 14 });
    const wait = waiting.nextRetryAt!.getTime() - Date.now();
    expect(wait).toBeGreaterThan(DAY - MINUTE);
    expect(wait).toBeLessThanOrEqual(DAY);

    await passWaits();
    await server.run();
    expect(await bank()).toBeUndefined();
    expect(await accounts()).toEqual([]);
  });

  it.each([
    ["a restart cut off days ago", { status: "processing", attempts: 4 }],
    [
      "an earlier version gave up",
      { status: "failed", attempts: 5, nextRetryAt: null },
    ],
  ])("one that %s is taken up", async (_how, fields) => {
    const server = buildServer();
    await receive("USER_PERMISSION_REVOKED", {
      ...fields,
      createdAt: ago(3 * DAY),
      updatedAt: ago(3 * DAY),
    });

    await server.run();

    expect(await bank()).toBeUndefined();
  });
});

// Plaid sends an error once, so nothing else says that the bank has stopped.
describe("an error that cannot be applied for long (w31-routine/769)", () => {
  const ERRORS = ["ERROR", "ITEM_LOGIN_REQUIRED"];
  const longAgo = { createdAt: ago(3 * DAY), updatedAt: ago(3 * DAY) };

  it.each(ERRORS)(
    "%s is applied after an outage, however long that was",
    async (code) => {
      const server = buildServer();
      server.state.bankError = "ITEM_LOGIN_REQUIRED";
      await receive(code);
      await server.runInOutage(14);

      const waiting = await event(code);
      expect(waiting).toMatchObject({ status: "failed", attempts: 14 });
      const wait = waiting.nextRetryAt!.getTime() - Date.now();
      expect(wait).toBeGreaterThan(DAY - MINUTE);
      expect(wait).toBeLessThanOrEqual(DAY);
      expect(await bank()).toMatchObject(HEALTHY);
      expect(server.state.asked).toBe(0);

      await server.runAll();
      expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
      expect(await event(code)).toMatchObject({ status: "completed" });
      expect(server.state.asked).toBe(1);
    },
  );

  it.each(
    ERRORS.flatMap((code) => [
      [code, "a restart cut off days ago", { status: "processing" }],
      [
        code,
        "an earlier version gave up",
        { status: "failed", attempts: 5, nextRetryAt: null },
      ],
    ]) as [string, string, EventFields][],
  )("%s that %s is applied", async (code, _how, fields) => {
    const server = buildServer();
    server.state.bankError = "ITEM_LOGIN_REQUIRED";
    await receive(code, { ...longAgo, ...fields });

    await server.run();

    expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
  });

  it.each([
    ["works", null, HEALTHY],
    ["does not", "ITEM_LOGIN_REQUIRED", NEEDS_SIGN_IN],
  ])(
    "lets the later news go first, and then counts as the bank is: it %s",
    async (_how, bankError, expected) => {
      const server = buildServer();
      await db.update(plaidItems).set(NEEDS_SIGN_IN);
      await receive("ERROR");
      await server.runInOutage(6);
      await receive("LOGIN_REPAIRED");
      server.state.bankError = bankError;

      // Both are due, and a bank has one turn in a run.
      await passWaits();
      await server.run();
      expect(await event("LOGIN_REPAIRED")).toMatchObject({
        status: "completed",
      });
      expect(await event("ERROR")).toMatchObject({ status: "failed" });

      await server.runAll();
      expect(await event("ERROR")).toMatchObject({ status: "completed" });
      expect(await bank()).toMatchObject(expected);
    },
  );

  it("does not stay in the way when it can never be applied", async () => {
    const server = buildServer();
    jest
      .spyOn(
        jest.requireMock<{ decryptToken: (token: string) => string }>(
          "@/features/plaid/utils/encryption",
        ),
        "decryptToken",
      )
      .mockImplementation(() => {
        throw new Error("bad decrypt");
      });
    await db.update(plaidItems).set(NEEDS_SIGN_IN);
    await receive("ERROR");
    await receive("LOGIN_REPAIRED");

    await server.runAll();

    expect(await event("ERROR")).toMatchObject({ status: "failed" });
    expect(await event("LOGIN_REPAIRED")).toMatchObject({
      status: "completed",
    });
  });

  it("takes no other bank's place in a run", async () => {
    const late = { status: "failed", attempts: 6, nextRetryAt: ago(MINUTE) };
    for (const id of ["late-1", "late-2"])
      await receive("ERROR", { ...longAgo, ...late, id, itemId: id });
    await receive("SYNC_UPDATES_AVAILABLE", { webhookType: "TRANSACTIONS" });
    const events = new PlaidWebhookEventPostgresModel();

    expect(await events.getPendingEvents(db, 1)).toMatchObject([
      { webhookCode: "SYNC_UPDATES_AVAILABLE" },
    ]);
    expect(await events.getPendingEvents(db)).toHaveLength(3);
  });

  it("is over when the user signs in meanwhile", async () => {
    const server = buildServer();
    await receive("ERROR");
    await server.runInOutage(6);

    await server.refresh();
    await server.reconcile();

    expect(await event("ERROR")).toMatchObject({ status: "completed" });
  });

  it.each([
    ["ERROR", 6, 64 * MINUTE],
    ["ERROR", 3000, DAY],
    ["USER_PERMISSION_REVOKED", 6, 64 * MINUTE],
    ["USER_PERMISSION_REVOKED", 3000, DAY],
  ])(
    "%s waits longer each time when it stops the process: attempt %i",
    async (code, attempts, expected) => {
      await receive(code, {
        status: "processing",
        attempts: attempts - 1,
        createdAt: ago(3 * DAY),
        updatedAt: ago(20 * MINUTE),
      });
      const events = new PlaidWebhookEventPostgresModel();

      expect(await events.getPendingEvents(db)).toEqual([]);

      const waiting = await event(code);
      expect(waiting).toMatchObject({ status: "failed", attempts });
      const wait = waiting.nextRetryAt!.getTime() - Date.now();
      expect(wait).toBeGreaterThan(expected - MINUTE);
      expect(wait).toBeLessThanOrEqual(expected);
    },
  );
});

// Plaid sends it once, and only for a sign-in outside this app's window.
describe("a repair that cannot be applied for long (w31-routine/770)", () => {
  const longAgo = { createdAt: ago(3 * DAY), updatedAt: ago(3 * DAY) };

  it("is applied after an outage, however long that was, and one sync follows", async () => {
    const server = buildServer();
    await db.update(plaidItems).set(NEEDS_SIGN_IN);
    await receive("LOGIN_REPAIRED");
    await server.runInOutage(14);

    const waiting = await event("LOGIN_REPAIRED");
    expect(waiting).toMatchObject({ status: "failed", attempts: 14 });
    const wait = waiting.nextRetryAt!.getTime() - Date.now();
    expect(wait).toBeGreaterThan(DAY - MINUTE);
    expect(wait).toBeLessThanOrEqual(DAY);
    expect(await bank()).toMatchObject(NEEDS_SIGN_IN);

    await server.runAll();
    expect(await bank()).toMatchObject({ ...HEALTHY, transactionsCursor: "1" });
    expect(await event("LOGIN_REPAIRED")).toMatchObject({
      status: "completed",
    });
    expect(server.state).toMatchObject({ asked: 1, syncs: 1 });
  });

  it.each([
    ["a restart cut off days ago", { status: "processing" }],
    [
      "an earlier version gave up",
      { status: "failed", attempts: 5, nextRetryAt: null },
    ],
  ] as [string, EventFields][])(
    "one that %s is applied",
    async (_how, fields) => {
      const server = buildServer();
      await db.update(plaidItems).set(NEEDS_SIGN_IN);
      await receive("LOGIN_REPAIRED", { ...longAgo, ...fields });

      await server.runAll();

      expect(await bank()).toMatchObject({
        ...HEALTHY,
        transactionsCursor: "1",
      });
      expect(server.state).toMatchObject({ asked: 1, syncs: 1 });
    },
  );

  it.each(["ITEM_LOGIN_REQUIRED", "ITEM_LOCKED"])(
    "lets the later news go first, and does not undo its error: %s",
    async (bankError) => {
      const server = buildServer();
      await db.update(plaidItems).set(NEEDS_SIGN_IN);
      await receive("LOGIN_REPAIRED");
      await server.runInOutage(6);
      await receive("ERROR");
      server.state.bankError = bankError;

      // Both are due, and a bank has one turn in a run.
      await passWaits();
      await server.run();
      expect(await event("ERROR")).toMatchObject({ status: "completed" });
      expect(await event("LOGIN_REPAIRED")).toMatchObject({ status: "failed" });

      await server.runAll();
      expect(await event("LOGIN_REPAIRED")).toMatchObject({
        status: "completed",
      });
      expect(await bank()).toMatchObject({
        status: "requires_reauth",
        errorCode: bankError,
      });
      // Nor was it set back for the time of a sync.
      expect(server.state).toMatchObject({ asked: 2, syncs: 0 });
    },
  );

  it.each([
    ["stopped", "the error", "LOGIN_REPAIRED"],
    ["stopped", "the repair", "ERROR"],
    // That one is the error's, whose healthy answer can be too early (763).
    ["active", "the error", "LOGIN_REPAIRED"],
    ["active", "the repair", "ERROR"],
  ])(
    "is followed by one sync when its error waits too: %s bank, %s is due first",
    async (was, _first, second) => {
      const server = buildServer();
      if (was === "stopped") await db.update(plaidItems).set(NEEDS_SIGN_IN);
      await receive("ERROR");
      await receive("LOGIN_REPAIRED");
      await server.runInOutage(12);

      await passWaits();
      await db
        .update(plaidWebhookEvents)
        .set({ nextRetryAt: ago(-60 * MINUTE) })
        .where(eq(plaidWebhookEvents.id, `event-${second}`));
      await server.run();
      expect(await bank()).toMatchObject(HEALTHY);

      await server.runAll();
      for (const code of ["ERROR", "LOGIN_REPAIRED"])
        expect(await event(code)).toMatchObject({ status: "completed" });
      expect(await bank()).toMatchObject(HEALTHY);
      expect(server.state.syncs).toBe(1);
    },
  );

  it("leaves an error that comes in while Plaid answers", async () => {
    const server = buildServer();
    await db.update(plaidItems).set(NEEDS_SIGN_IN);
    await receive("LOGIN_REPAIRED");
    await server.runInOutage(6);
    server.state.whileAsked = () => {
      server.state.whileAsked = undefined;
      server.state.bankError = "ITEM_LOCKED";
      return receive("ERROR");
    };

    await server.runAll();

    expect(await bank()).toMatchObject({
      status: "requires_reauth",
      errorCode: "ITEM_LOCKED",
    });
  });

  it("changes nothing when the user signs in meanwhile", async () => {
    const server = buildServer();
    await db.update(plaidItems).set(NEEDS_SIGN_IN);
    await receive("LOGIN_REPAIRED");
    await server.runInOutage(6);
    await server.refresh();
    await server.reconcile();
    expect(server.state.syncs).toBe(1);

    await server.runAll();

    expect(await event("LOGIN_REPAIRED")).toMatchObject({
      status: "completed",
    });
    expect(await bank()).toMatchObject(HEALTHY);
    expect(server.state.syncs).toBe(1);
  });

  it("changes nothing while Plaid cannot be asked, and is tried again", async () => {
    const server = buildServer();
    await db.update(plaidItems).set(NEEDS_SIGN_IN);
    await receive("LOGIN_REPAIRED");
    await server.runInOutage(6);
    server.state.plaidDown = refusal("API_ERROR", "INTERNAL_SERVER_ERROR", 500);

    await server.runAll();
    expect(await event("LOGIN_REPAIRED")).toMatchObject({ status: "failed" });
    expect(await bank()).toMatchObject(NEEDS_SIGN_IN);

    server.state.plaidDown = undefined;
    await server.runAll();
    expect(await bank()).toMatchObject(HEALTHY);
    expect(server.state.syncs).toBe(1);
  });

  it("brings back the warning that the error had hidden", async () => {
    const server = buildServer();
    await receive("PENDING_DISCONNECT", endsIn(5 * DAY));
    await server.run();
    server.state.bankError = "ITEM_LOGIN_REQUIRED";
    await receive("ERROR");
    await server.run();
    server.state.bankError = null;
    await receive("LOGIN_REPAIRED");
    await server.runInOutage(6);
    expect(await bank()).toMatchObject(NEEDS_SIGN_IN);

    await server.runAll();

    expect(await bank()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
    });
    expect(server.state.syncs).toBe(1);
  });

  it.each([
    ["has outlived its day", null, HEALTHY],
    ["has ended", "ITEM_LOGIN_REQUIRED", NEEDS_SIGN_IN],
  ])(
    "takes a warning whose day is past from a bank only when Plaid says that it works: it %s",
    async (_how, bankError, expected) => {
      const server = buildServer();
      await receive("LOGIN_REPAIRED");
      await server.runInOutage(6);
      await receive("PENDING_DISCONNECT", endsIn(-MINUTE));
      await passWaits();
      await server.run();
      expect(await bank()).toMatchObject({ errorCode: "PENDING_DISCONNECT" });
      server.state.bankError = bankError;

      await server.runAll();

      expect(await bank()).toMatchObject(expected);
      // It was active before, so nothing was missed.
      expect(server.state.syncs).toBe(0);
    },
  );
});

// That sync is also what shows that an old word of a repair was wrong.
it("the sync of a repaired bank outlasts an outage, however long", async () => {
  const server = buildServer();
  server.state.bankError = "ITEM_LOGIN_REQUIRED";
  await db.update(plaidItems).set(NEEDS_SIGN_IN);
  await receive("LOGIN_REPAIRED");
  await server.run();
  await server.runInOutage(14);
  expect(await bank()).toMatchObject(HEALTHY);

  await server.runAll();

  expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
});

// The codes stand here once more, as Plaid's pages have them.
describe("a bank that Plaid refuses to sync", () => {
  const GONE = ["ITEM_NOT_FOUND", "MFA_NOT_SUPPORTED"];
  const SIGN_IN_REFUSED = {
    category: "BAD_USER_INPUT",
    metadata: { reasonCode: "BANK_LOGIN_REQUIRED" },
  };
  const ENDED = {
    category: "BAD_USER_INPUT",
    metadata: { reasonCode: "BANK_CONNECTION_ENDED" },
  };
  const WARNED = { status: "active", errorCode: "PENDING_DISCONNECT" };
  const warned = async () => {
    const server = buildServer();
    await receive("PENDING_DISCONNECT", endsIn(5 * DAY));
    await server.run();
    expect(await bank()).toMatchObject(WARNED);
    return server;
  };

  it.each([
    ["ITEM_ERROR", "ITEM_LOGIN_REQUIRED"],
    ["ITEM_ERROR", "ITEM_LOCKED"],
    ["ITEM_ERROR", "PASSWORD_RESET_REQUIRED"],
    ["ITEM_ERROR", "USER_SETUP_REQUIRED"],
    ["ITEM_ERROR", "INVALID_CREDENTIALS"],
    ["ITEM_ERROR", "INVALID_MFA"],
    ["ITEM_ERROR", "INVALID_UPDATED_USERNAME"],
    ["ITEM_ERROR", "INSUFFICIENT_CREDENTIALS"],
    ["ITEM_ERROR", "ACCESS_NOT_GRANTED"],
    ["ITEM_ERROR", "PRODUCTS_NOT_SUPPORTED"],
    ["INVALID_INPUT", "USER_PERMISSION_REVOKED"],
    ["ITEM_ERROR", "NO_ACCOUNTS"],
    ["ITEM_ERROR", "ITEM_NOT_SUPPORTED"],
  ])("asks for the sign-in that mends it: %s %s", async (type, code) => {
    const server = buildServer();
    server.state.plaidDown = refusal(type, code);

    await expect(server.sync()).rejects.toMatchObject(SIGN_IN_REFUSED);

    expect(await bank()).toMatchObject({
      status: "requires_reauth",
      errorCode: code,
      errorMessage: "x",
    });
    await expect(server.sync()).rejects.toMatchObject(SIGN_IN_REFUSED);
    expect(server.state.syncs).toBe(1);
  });

  it.each(GONE)(
    "says that only another connection helps, and offers no sign-in: %s",
    async (code) => {
      const server = buildServer();
      server.state.bankError = code;

      await expect(server.sync()).rejects.toMatchObject(ENDED);

      expect(await bank()).toMatchObject({
        status: "disabled",
        errorCode: code,
        errorMessage: expect.stringMatching(
          /disconnect the bank and connect it again.*Disconnecting deletes/,
        ),
      });
      await expect(server.sync()).rejects.toMatchObject(ENDED);
      expect(server.state.syncs).toBe(1);
    },
  );

  it.each([
    ["INSTITUTION_ERROR", "INSTITUTION_DOWN", 400],
    ["INSTITUTION_ERROR", "INSTITUTION_NOT_AVAILABLE", 400],
    ["RATE_LIMIT_EXCEEDED", "TRANSACTIONS_SYNC_LIMIT", 429],
    ["API_ERROR", "INTERNAL_SERVER_ERROR", 500],
    ["ITEM_ERROR", "INVALID_SEND_METHOD", 400],
    ["ITEM_ERROR", "ITEM_CONCURRENTLY_DELETED", 400],
    ["ITEM_ERROR", "PRODUCT_NOT_ENABLED", 400],
    ["INVALID_INPUT", "INVALID_ACCESS_TOKEN", 400],
    ["INVALID_INPUT", "INVALID_API_KEYS", 400],
    ["ITEM_ERROR", "A_CODE_THAT_PLAID_ADDS_LATER", 400],
  ])(
    "stays as it is, its warning too, and is tried again: %s %s",
    async (...why) => {
      const server = await warned();
      server.state.plaidDown = refusal(...why);
      await receive("SYNC_UPDATES_AVAILABLE", { webhookType: "TRANSACTIONS" });

      await expect(server.sync()).rejects.toMatchObject({
        category: "INTERNAL_SERVER_ERROR",
      });
      await server.run();

      expect(await bank()).toMatchObject(WARNED);
      expect(await event("SYNC_UPDATES_AVAILABLE")).toMatchObject({
        status: "failed",
        attempts: 1,
      });

      server.state.plaidDown = undefined;
      await server.runAll();
      expect(await bank()).toMatchObject({
        ...WARNED,
        transactionsCursor: "1",
      });
    },
  );

  // An old LOGIN_REPAIRED, and a healthy answer that came too early (763).
  it.each([
    ["LOGIN_REPAIRED", "ITEM_LOCKED", "requires_reauth"],
    ["LOGIN_REPAIRED", "ITEM_NOT_FOUND", "disabled"],
    ["ERROR", "ITEM_LOCKED", "requires_reauth"],
    ["ERROR", "ITEM_NOT_FOUND", "disabled"],
  ])(
    "is found out by the one sync that follows %s: %s",
    async (code, bankError, status) => {
      const server = buildServer();
      if (code === "LOGIN_REPAIRED")
        await db.update(plaidItems).set(NEEDS_SIGN_IN);
      await receive(code);
      await server.run();
      expect(await bank()).toMatchObject(HEALTHY);
      server.state.bankError = bankError;

      await server.runAll();

      expect(await bank()).toMatchObject({ status, errorCode: bankError });
      expect(server.state.syncs).toBe(1);
    },
  );

  it.each([
    ["active", HEALTHY],
    ["stopped", NEEDS_SIGN_IN],
  ])(
    "an error that Plaid names but that says nothing of the sign-in changes nothing: %s bank",
    async (_was, before) => {
      const server = buildServer();
      await db.update(plaidItems).set(before as typeof NEEDS_SIGN_IN);
      server.state.bankError = "INSTITUTION_DOWN";
      await receive("ERROR");

      await server.run();
      await expect(server.refresh()).rejects.toMatchObject({
        category: "SERVICE_UNAVAILABLE",
      });

      expect(await bank()).toMatchObject(before);
      expect(await event("ERROR")).toMatchObject({
        status: "failed",
        errorMessage: expect.stringContaining("INSTITUTION_DOWN"),
      });

      server.state.bankError = "ITEM_LOCKED";
      await server.runAll();
      expect(await bank()).toMatchObject({
        status: "requires_reauth",
        errorCode: "ITEM_LOCKED",
      });
    },
  );

  it("is refused in the same words when its accounts are read", async () => {
    const server = buildServer();
    for (const [code, answer] of [
      ["ITEM_LOCKED", SIGN_IN_REFUSED],
      ["ITEM_NOT_FOUND", ENDED],
    ] as const) {
      server.state.bankError = code;
      await expect(server.reconcile()).rejects.toMatchObject(answer);
    }
    expect(await accounts()).toEqual(["checking", "savings"]);
  });

  it("has the same error after a status refresh", async () => {
    const server = buildServer();
    for (const [code, status] of [
      ["ITEM_LOCKED", "requires_reauth"],
      ["ITEM_NOT_FOUND", "disabled"],
    ]) {
      server.state.plaidDown = refusal("ITEM_ERROR", code);
      await expect(server.refresh()).resolves.toMatchObject({
        status,
        errorCode: code,
      });
    }
  });

  it("keeps the message that only another connection helps until Plaid finds it well", async () => {
    const server = buildServer();
    server.state.bankError = "ITEM_NOT_FOUND";
    await expect(server.sync()).rejects.toMatchObject(ENDED);
    const ended = await bank();

    await receive("PENDING_DISCONNECT", endsIn(5 * DAY));
    await receive("CONSENT_UPDATED", {
      rawBody: JSON.stringify({
        consent_expiration_time: ago(-3 * DAY).toISOString(),
      }),
    });
    await receive("SYNC_UPDATES_AVAILABLE", { webhookType: "TRANSACTIONS" });
    await server.runAll();

    expect(await bank()).toEqual(ended);
    // Its user has to act, so nothing tries it again.
    expect(await event("SYNC_UPDATES_AVAILABLE")).toMatchObject({
      status: "completed",
    });

    server.state.bankError = null;
    await server.refresh();
    await server.runAll();
    expect(await bank()).toMatchObject({ ...WARNED, transactionsCursor: "1" });
  });

  it("is not stopped by an old answer when it was mended meanwhile", async () => {
    const server = buildServer();
    server.state.bankError = "ITEM_NOT_FOUND";
    await expect(server.sync()).rejects.toMatchObject(ENDED);
    await receive("ERROR");
    server.state.whileAsked = async () => {
      server.state.whileAsked = undefined;
      server.state.bankError = null;
      await server.refresh();
    };

    await server.runAll();

    expect(await bank()).toMatchObject({ ...HEALTHY, transactionsCursor: "1" });
  });

  describe("and its Reconnect", () => {
    it.each([
      ["INVALID_INPUT", "USER_PERMISSION_REVOKED"],
      ["ITEM_ERROR", "ITEM_NOT_FOUND"],
    ])(
      "says so when Plaid opens no window for it: %s %s",
      async (type, code) => {
        const server = buildServer();
        server.state.plaidDown = refusal(type, "USER_PERMISSION_REVOKED");
        await expect(server.sync()).rejects.toMatchObject(SIGN_IN_REFUSED);
        server.state.noWindow = refusal(type, code);

        await expect(server.reconnect()).rejects.toMatchObject(ENDED);

        expect(await bank()).toMatchObject({
          status: "disabled",
          errorCode: code,
        });
        await expect(server.sync()).rejects.toMatchObject(ENDED);
      },
    );

    // w31-routine/774. It was an unknown failure, and the next try the same.
    it.each([
      ["that needs the sign-in", "ERROR"],
      ["that Plaid only warns about", "PENDING_DISCONNECT"],
    ])(
      "says so when Plaid no longer supports it, for a bank %s",
      async (_, code) => {
        const server = buildServer();
        if (code === "ERROR") server.state.bankError = "ITEM_LOGIN_REQUIRED";
        await receive(code);
        await server.runAll();
        const before = await bank();
        server.state.noWindow = refusal(
          "INSTITUTION_ERROR",
          "INSTITUTION_NO_LONGER_SUPPORTED",
        );

        await expect(server.reconnect()).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          message: expect.stringContaining("no longer supports a new sign-in"),
          metadata: {
            reasonCode: "BANK_CONNECTION_ENDED",
            errorCode: "INSTITUTION_NO_LONGER_SUPPORTED",
            hint: expect.stringMatching(
              /may still accept a new connection.*Import the transactions.*Disconnecting deletes/,
            ),
          },
        });

        // Whether it still syncs is not known from this.
        expect(before.status).toBe(
          code === "ERROR" ? "requires_reauth" : "active",
        );
        expect(await bank()).toEqual(before);
      },
    );

    it("is offered again after any other failure", async () => {
      const server = buildServer();
      server.state.bankError = "USER_PERMISSION_REVOKED";
      await expect(server.sync()).rejects.toMatchObject(SIGN_IN_REFUSED);
      const before = await bank();
      server.state.noWindow = refusal(
        "API_ERROR",
        "INTERNAL_SERVER_ERROR",
        500,
      );

      await expect(server.reconnect()).rejects.toBe(server.state.noWindow);

      expect(await bank()).toEqual(before);
    });

    it.each([
      ["NO_ACCOUNTS", true],
      ["ITEM_LOCKED", false],
    ])("offers the accounts to choose from: %s %s", async (code, offers) => {
      const server = buildServer();
      server.state.bankError = code;
      await expect(server.sync()).rejects.toMatchObject(SIGN_IN_REFUSED);

      await server.reconnect();

      expect(server.state.offersAccounts).toBe(offers);
    });
  });
});

// Plaid's pages say of the first two that only an update of Plaid's resolves them,
// and of the third that the request is not to be repeated. They do not say that
// `/item/get` tells of them, so here it does not.
describe("a bank that only Plaid can mend (w31-routine/773)", () => {
  const LIMIT = "TRANSACTIONS_SYNC_ITEM_LIMIT_EXCEEDED";
  const PASSING = ["INSTITUTION_NO_LONGER_SUPPORTED", "UNSUPPORTED_RESPONSE"];
  const ENDED = {
    category: "BAD_USER_INPUT",
    message: expect.stringContaining("no new transactions come in"),
    metadata: { reasonCode: "BANK_CONNECTION_ENDED" },
  };
  const stopped = (errorCode: string) => ({
    status: "disabled",
    errorCode,
    errorMessage: expect.stringContaining("no new transactions come in"),
  });
  const refuseWith = (code: string) =>
    refusal(code === LIMIT ? "TRANSACTIONS_ERROR" : "INSTITUTION_ERROR", code);
  const MISSED = {
    transactionId: "missed",
    accountId: "checking",
    amount: 12.5,
    date: "2026-12-31",
    name: "Example Shop",
    isPending: false,
  };
  const staged = async () =>
    (await db.select().from(plaidTransactions)).map(
      ({ transactionId }) => transactionId,
    );
  /** The events with which this server itself asks for a sync. */
  const ownSyncs = () =>
    db
      .select()
      .from(plaidWebhookEvents)
      .where(eq(plaidWebhookEvents.webhookCode, "BANK_REPAIRED"));
  const newsOfTransactions = (id = "news") =>
    receive("SYNC_UPDATES_AVAILABLE", { id, webhookType: "TRANSACTIONS" });
  /** A bank with one staged transaction that Plaid then refuses to sync. */
  const stoppedBank = async (code: string) => {
    const server = buildServer();
    server.state.added = [{ ...MISSED, transactionId: "before" }];
    await server.sync();
    server.state.added = [MISSED];
    server.state.syncRefusal = refuseWith(code);
    return server;
  };

  it.each([...PASSING, LIMIT])(
    "says so and why, asks for nothing, and keeps what came in: %s",
    async (code) => {
      const server = await stoppedBank(code);

      const answer = await server.sync().catch((error: unknown) => error);

      expect(answer).toMatchObject(ENDED);
      const { message, metadata } = answer as {
        message: string;
        metadata: { hint: string };
      };
      expect(await bank()).toMatchObject({
        ...stopped(code),
        errorMessage: `${message} ${metadata.hint}`,
        transactionsCursor: "1",
      });
      expect(metadata.hint).not.toMatch(/try again|sync again|Reconnect/i);
      expect(metadata.hint).toMatch(/disconnecting deletes/i);
      // A preview is refused alike, and changes nothing.
      const before = await bank();
      await expect(server.sync(true)).rejects.toMatchObject({ message });
      expect(await bank()).toEqual(before);
      expect(await staged()).toEqual(["before"]);
      expect(await accounts()).toEqual(["checking", "savings"]);

      await expect(server.unlink()).resolves.toMatchObject({ unlinked: true });
      await server.runAll();
      expect(await db.select().from(plaidItems)).toEqual([]);
      // Nothing asks Plaid about it any more.
      for (const { status } of await ownSyncs())
        expect(status).toBe("completed");
    },
  );

  it.each(PASSING)(
    "only advises another connection when one may help: %s",
    async (code) => {
      const server = await stoppedBank(code);
      await expect(server.sync()).rejects.toMatchObject(ENDED);
      const { errorMessage } = await bank();
      expect(errorMessage).toContain("Plaid is asked again about once a day");
      expect(/connect it again/.test(errorMessage!)).toBe(
        code === "INSTITUTION_NO_LONGER_SUPPORTED",
      );
    },
  );

  const WAYS_TO_STOP: Record<
    string,
    (server: ReturnType<typeof buildServer>, code: string) => Promise<unknown>
  > = {
    "the user's Sync": (server) => server.sync().catch(() => {}),
    "word of new transactions": async (server) => {
      await newsOfTransactions();
      await server.run();
    },
    "the sync after a repair": async (server) => {
      await db.update(plaidItems).set(NEEDS_SIGN_IN);
      await receive("LOGIN_REPAIRED");
      await server.run();
      await passWaits();
      await server.run();
    },
    "a reconnect": async (server) => {
      await db.update(plaidItems).set(NEEDS_SIGN_IN);
      await server.refresh();
      await server.reconcile();
    },
    "an ERROR": async (server, code) => {
      server.state.bankError = code;
      await receive("ERROR");
      await server.run();
      server.state.bankError = null;
    },
    "a status refresh": async (server, code) => {
      server.state.bankError = code;
      await server.refresh();
      server.state.bankError = null;
    },
  };
  it.each(
    PASSING.flatMap((code) =>
      Object.keys(WAYS_TO_STOP).map((way) => [code, way]),
    ),
  )(
    "comes back by itself when Plaid answers again, however late: %s, found by %s",
    async (code, way) => {
      const server = await stoppedBank(code);
      await WAYS_TO_STOP[way](server, code);
      expect(await bank()).toMatchObject(stopped(code));

      for (let run = 0; run < 14; run += 1) {
        await passWaits();
        await server.run();
      }

      expect(await bank()).toMatchObject(stopped(code));
      // One sync goes on asking, at least once a day.
      const waiting = (await ownSyncs()).filter(
        ({ status }) => status !== "completed",
      );
      expect(waiting).toHaveLength(1);
      const wait = waiting[0].nextRetryAt!.getTime() - Date.now();
      expect(wait).toBeGreaterThan(DAY - MINUTE);
      expect(wait).toBeLessThanOrEqual(DAY);

      server.state.syncRefusal = undefined;
      await server.runAll();

      expect(await bank()).toMatchObject({
        ...HEALTHY,
        transactionsCursor: "1",
      });
      expect(await staged()).toEqual(["before", "missed"]);
      for (const { status } of await ownSyncs())
        expect(status).toBe("completed");
    },
  );

  it.each(PASSING)(
    "comes back with the next word of new transactions, or the user's own Sync: %s",
    async (code) => {
      for (const ask of [
        async (server: ReturnType<typeof buildServer>) => {
          await newsOfTransactions("later");
          await server.run();
        },
        (server: ReturnType<typeof buildServer>) => server.sync(),
      ]) {
        const server = await stoppedBank(code);
        await expect(server.sync()).rejects.toMatchObject(ENDED);
        // While Plaid still refuses, that word is not repeated, as the bank's own
        // sync is, and brings no second one of those.
        await newsOfTransactions("refused");
        await server.run();
        expect(await ownSyncs()).toHaveLength(1);

        server.state.syncRefusal = undefined;
        await ask(server);
        expect(await bank()).toMatchObject(HEALTHY);
        await db.execute(sql`truncate ${plaidWebhookEvents}`);
      }
    },
  );

  it("is not asked about again by this server when its history is too large, but by its user", async () => {
    const server = await stoppedBank(LIMIT);
    await db.update(plaidItems).set({ transactionsCursor: null });
    await newsOfTransactions();
    await server.run();
    expect(await bank()).toMatchObject(stopped(LIMIT));
    const { syncs } = server.state;

    await newsOfTransactions("later");
    await server.runAll();
    expect(server.state.syncs).toBe(syncs);
    expect(await ownSyncs()).toEqual([]);

    await expect(server.sync()).rejects.toMatchObject(ENDED);
    server.state.syncRefusal = undefined;
    await server.sync();
    expect(await bank()).toMatchObject(HEALTHY);
    expect(await staged()).toEqual(["before", "missed"]);
  });

  it.each(
    [...PASSING, LIMIT].flatMap((code) =>
      ["refresh", "LOGIN_REPAIRED", "ERROR"].map((news) => [code, news]),
    ),
  )(
    "is not called active because Plaid finds no error in the connection: %s, %s",
    async (code, news) => {
      const server = await stoppedBank(code);
      await expect(server.sync()).rejects.toMatchObject(ENDED);
      const before = await bank();

      if (news === "refresh")
        await expect(server.refresh()).resolves.toMatchObject(stopped(code));
      else {
        await receive(news);
        await server.run();
        expect(await event(news)).toMatchObject({ status: "completed" });
      }

      expect(await bank()).toEqual(before);
    },
  );

  it("is refused in the same words when its accounts are read", async () => {
    const server = buildServer();
    for (const code of [...PASSING, LIMIT]) {
      server.state.bankError = code;
      await expect(server.reconcile()).rejects.toMatchObject(ENDED);
    }
  });

  it("asks for the sign-in when Plaid does meanwhile", async () => {
    const server = await stoppedBank("UNSUPPORTED_RESPONSE");
    await expect(server.sync()).rejects.toMatchObject(ENDED);
    server.state.bankError = "ITEM_LOGIN_REQUIRED";

    await server.runAll();

    expect(await bank()).toMatchObject(NEEDS_SIGN_IN);
    expect((await ownSyncs()).map(({ status }) => status)).toEqual([
      "completed",
    ]);
  });

  it("brings back the warning that the error had hidden", async () => {
    const server = await stoppedBank("UNSUPPORTED_RESPONSE");
    await receive("PENDING_DISCONNECT", endsIn(5 * DAY));
    await server.run();
    await expect(server.sync()).rejects.toMatchObject(ENDED);
    server.state.syncRefusal = undefined;

    await server.runAll();

    expect(await bank()).toMatchObject({
      status: "active",
      errorCode: "PENDING_DISCONNECT",
    });
  });

  it("keeps an error that comes in while Plaid answers the sync again", async () => {
    const server = await stoppedBank("UNSUPPORTED_RESPONSE");
    await expect(server.sync()).rejects.toMatchObject(ENDED);
    server.state.syncRefusal = undefined;
    server.state.during = async () => {
      server.state.during = undefined;
      server.state.bankError = "ITEM_NOT_FOUND";
      await server.refresh();
      server.state.bankError = null;
    };

    await server.sync();

    expect(await bank()).toMatchObject({
      status: "disabled",
      errorCode: "ITEM_NOT_FOUND",
    });
  });
});
