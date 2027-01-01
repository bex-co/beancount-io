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
import type { AppConfig } from "@/config/config";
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
import type { AppLayers } from "@/foundation/composition";
import { createPlaidWebhookProcessorJob } from "../plaid-webhook-processor-job";

/**
 * What becomes of Plaid's notifications when the sync they ask for fails, hangs
 * or is cut off (w31-routine/752), against PostgreSQL. The job, the sync and the
 * models are the real ones; Plaid, the ledger and the authorization decision are
 * not.
 */

jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (token: string) => token,
}));

/** Shortens the job's limit for one event; unset, the real one holds. */
let mockWaitMs: number | undefined;
jest.mock("@/shared/with-timeout", () => {
  const { withTimeout } = jest.requireActual<
    typeof import("@/shared/with-timeout")
  >("@/shared/with-timeout");
  return {
    withTimeout: ((fn, ms, message) =>
      withTimeout(fn, mockWaitMs ?? ms, message)) as typeof withTimeout,
  };
});

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const USER_ID = "user_fixture";
const LEDGER_REPO_ID = 42;
const LEDGER = {
  data: { success: true, data: { id: LEDGER_REPO_ID, full_name: "o/l" } },
};
const MINUTE = 60_000;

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
  mockWaitMs = undefined;
  await db.execute(sql`truncate ${plaidItems} cascade`);
  await db.execute(sql`truncate ${plaidWebhookEvents}`);
});

afterEach(() => jest.restoreAllMocks());

const link = (...ids: string[]) =>
  db.insert(plaidItems).values(
    ids.map((id) => ({
      id,
      userId: USER_ID,
      ledgerRepoId: LEDGER_REPO_ID,
      itemId: `item-${id}`,
      accessToken: id,
      institutionId: "ins_fixture",
      institutionName: "Example Bank",
    })),
  );

const ago = (ms: number) => new Date(Date.now() - ms);

/** A stored notification for a bank, by default of new transactions. */
const notify = (
  bankId: string,
  fields: Partial<typeof plaidWebhookEvents.$inferInsert> = {},
) =>
  db.insert(plaidWebhookEvents).values({
    id: `event-${bankId}`,
    webhookType: "TRANSACTIONS",
    webhookCode: "SYNC_UPDATES_AVAILABLE",
    itemId: `item-${bankId}`,
    rawBody: "{}",
    createdAt: new Date(),
    ...fields,
  });

const eventOf = async (bankId: string) => {
  const [event] = await db
    .select()
    .from(plaidWebhookEvents)
    .where(eq(plaidWebhookEvents.id, `event-${bankId}`));
  return event;
};
const bankOf = async (bankId: string) => {
  const [bank] = await db
    .select()
    .from(plaidItems)
    .where(eq(plaidItems.id, bankId));
  return bank;
};
/** Lets the wait before the event's next attempt pass. */
const passBackoff = (bankId: string) =>
  db
    .update(plaidWebhookEvents)
    .set({ nextRetryAt: ago(1000) })
    .where(eq(plaidWebhookEvents.id, `event-${bankId}`));

const staged = async () =>
  (
    await db
      .select({ id: plaidTransactions.transactionId })
      .from(plaidTransactions)
  )
    .map(({ id }) => id)
    .sort();

const plaidRefusal = (errorCode: string) =>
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

async function until(reached: () => Promise<boolean>) {
  while (!(await reached())) await new Promise((r) => setTimeout(r, 20));
}

/**
 * The job over a Plaid whose banks each have one new transaction. `during` runs
 * while Plaid answers for a bank, and can refuse for it.
 */
function buildJob(
  during: Record<string, () => unknown> = {},
  plaidItem = new PlaidItemPostgresModel(),
) {
  const synced: string[] = [];
  const plaidClient = {
    getItem: async () => ({
      error: { errorCode: "ITEM_LOGIN_REQUIRED", errorMessage: "fixture" },
    }),
    getAccounts: async (bankId: string) => [
      {
        accountId: `account-${bankId}`,
        name: "Checking",
        type: "depository",
        subtype: null,
        mask: null,
        currency: "USD",
      },
    ],
    transactionsSync: async (bankId: string, cursor?: string) => {
      synced.push(bankId);
      await during[bankId]?.();
      return {
        added: cursor
          ? []
          : [
              {
                transactionId: `charge-${bankId}`,
                accountId: `account-${bankId}`,
                amount: 12.5,
                date: "2026-12-30",
                name: "Example Grocer",
                merchantName: null,
                category: null,
                isPending: false,
                pendingTransactionId: null,
              },
            ],
        modified: [],
        removed: [],
        nextCursor: "1",
        hasMore: false,
      };
    },
  };
  const { task } = createPlaidWebhookProcessorJob(
    {
      database: {
        db,
        models: {
          plaidItem,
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
      services: {
        authorization: { authorizeOrThrow: async () => ({ allowed: true }) },
      },
    } as unknown as AppLayers,
    {} as AppConfig,
  );
  return { synced, task };
}

describe("a notification whose sync fails", () => {
  it("is tried again, later each time, until the bank answers", async () => {
    await link("bank");
    await notify("bank");
    let failures = 2;
    const { synced, task } = buildJob({
      bank: () => {
        if (failures-- > 0) throw plaidRefusal("INSTITUTION_DOWN");
      },
    });

    for (const [attempts, minutes] of [
      [1, 2],
      [2, 4],
    ]) {
      const before = Date.now();
      await task();
      const event = await eventOf("bank");
      expect(event).toMatchObject({ status: "failed", attempts });
      const wait = event.nextRetryAt!.getTime() - before;
      expect(wait).toBeGreaterThanOrEqual(minutes * MINUTE);
      expect(wait).toBeLessThan((minutes + 1) * MINUTE);

      // Not before the wait is over.
      await task();
      expect(synced).toHaveLength(attempts);
      await passBackoff("bank");
    }

    await task();
    expect(await eventOf("bank")).toMatchObject({ status: "completed" });
    expect(await staged()).toEqual(["charge-bank"]);
    expect(await bankOf("bank")).toMatchObject({ status: "active" });
  });

  it("is given up after the last attempt, and says why", async () => {
    await link("bank");
    await notify("bank");
    const { synced, task } = buildJob({
      bank: () => {
        throw plaidRefusal("INSTITUTION_DOWN");
      },
    });

    for (let run = 1; run <= 7; run += 1) {
      await task();
      if (run < 5) await passBackoff("bank");
    }

    expect(synced).toHaveLength(5);
    expect(await eventOf("bank")).toMatchObject({
      status: "failed",
      attempts: 5,
      nextRetryAt: null,
      errorMessage: expect.stringContaining("INSTITUTION_DOWN"),
    });
  });

  it("is not repeated when only the user's sign-in can help, and the bank asks for it", async () => {
    await link("bank");
    await notify("bank");
    const { synced, task } = buildJob({
      bank: () => {
        throw plaidRefusal("ITEM_LOGIN_REQUIRED");
      },
    });

    await task();
    expect(await bankOf("bank")).toMatchObject({
      status: "requires_reauth",
      errorCode: "ITEM_LOGIN_REQUIRED",
    });
    expect(await eventOf("bank")).toMatchObject({
      status: "completed",
      attempts: 0,
    });

    // Nor for a later notification, before the user has signed in.
    await notify("bank", { id: "event-later" });
    await task();
    expect(synced).toHaveLength(1);
    expect(await eventOf("later")).toMatchObject({
      status: "completed",
      attempts: 0,
    });
  });
});

describe("a repeated sync", () => {
  it("stages nothing twice after one that failed with its rows written", async () => {
    await link("bank");
    await notify("bank");
    const plaidItem = new PlaidItemPostgresModel();
    jest
      .spyOn(plaidItem, "updateForBinding")
      .mockRejectedValueOnce(
        new Error("Failed query: update plaid_items\nparams: a-bound-value"),
      );
    const { task } = buildJob({}, plaidItem);

    await task();
    expect(await staged()).toEqual(["charge-bank"]);
    expect(await bankOf("bank")).toMatchObject({ transactionsCursor: null });
    // The values of a failed query are the user's: the event keeps none.
    expect(await eventOf("bank")).toMatchObject({
      status: "failed",
      errorMessage: "Transaction sync failed: Failed query: update plaid_items",
    });

    await passBackoff("bank");
    await task();
    expect(await staged()).toEqual(["charge-bank"]);
    expect(await bankOf("bank")).toMatchObject({ transactionsCursor: "1" });
    expect(await eventOf("bank")).toMatchObject({ status: "completed" });
  });

  it("stages nothing twice after one that outlasted the limit and ended later", async () => {
    await link("bank");
    await notify("bank");
    const plaid = gate();
    const { synced, task } = buildJob({ bank: () => plaid.opened });

    mockWaitMs = 500;
    await task();
    expect(synced).toHaveLength(1);
    expect(await eventOf("bank")).toMatchObject({
      status: "failed",
      attempts: 1,
      errorMessage: expect.stringContaining("60 s"),
    });
    expect(await staged()).toEqual([]);

    // The next attempt waits for the sync that still runs, and then follows it.
    mockWaitMs = undefined;
    await passBackoff("bank");
    const retry = task();
    await until(async () => (await eventOf("bank")).status === "processing");
    plaid.open();
    await retry;
    expect(synced).toHaveLength(2);
    expect(await staged()).toEqual(["charge-bank"]);
    expect(await eventOf("bank")).toMatchObject({ status: "completed" });
  });
});

describe("a notification left in processing", () => {
  const left = (ms: number) => ({
    status: "processing",
    createdAt: ago(ms),
    updatedAt: ago(ms),
  });

  it("is taken up again once no sync can still be working on it", async () => {
    await link("stopped", "working", "last-attempt");
    await notify("stopped", left(16 * MINUTE));
    await notify("working", left(14 * MINUTE));
    await notify("last-attempt", { ...left(16 * MINUTE), attempts: 4 });
    const { synced, task } = buildJob();

    await task();

    expect(synced).toEqual(["stopped"]);
    expect(await staged()).toEqual(["charge-stopped"]);
    expect(await eventOf("stopped")).toMatchObject({
      status: "completed",
      attempts: 1,
    });
    expect(await eventOf("working")).toMatchObject({
      status: "processing",
      attempts: 0,
    });
    // One that stops the process each time must not do so for ever.
    expect(await eventOf("last-attempt")).toMatchObject({
      status: "failed",
      attempts: 5,
      errorMessage: expect.stringContaining("interrupted"),
    });
  });

  it("is left alone when it tells of a bank's repair long ago", async () => {
    await link("bank");
    await db.update(plaidItems).set({ status: "requires_reauth" });
    const signIn = { webhookType: "ITEM", webhookCode: "LOGIN_REPAIRED" };
    await notify("bank", { ...signIn, ...left(25 * 60 * MINUTE) });
    const { task } = buildJob();

    await task();
    expect(await bankOf("bank")).toMatchObject({ status: "requires_reauth" });

    await notify("bank", {
      ...signIn,
      ...left(16 * MINUTE),
      id: "event-recent",
    });
    await task();
    expect(await bankOf("bank")).toMatchObject({ status: "active" });
  });
});

describe("the processor", () => {
  it("shares no notification with another that runs at the same time", async () => {
    const banks = Array.from({ length: 12 }, (_, i) => `bank-${i}`);
    await link(...banks);
    for (const bank of banks) await notify(bank);

    // Both read the list before either takes an event from it.
    const read = PlaidWebhookEventPostgresModel.prototype.getPendingEvents;
    const bothRead = gate();
    let reads = 0;
    jest
      .spyOn(PlaidWebhookEventPostgresModel.prototype, "getPendingEvents")
      .mockImplementation(async function (
        this: PlaidWebhookEventPostgresModel,
        ...args
      ) {
        const events = await read.apply(this, args);
        if (++reads === 2) bothRead.open();
        await bothRead.opened;
        return events;
      });
    const [one, other] = [buildJob(), buildJob()];

    await Promise.all([one.task(), other.task()]);

    expect([...one.synced, ...other.synced].sort()).toEqual([...banks].sort());
    for (const bank of banks)
      expect(await eventOf(bank)).toMatchObject({
        status: "completed",
        attempts: 0,
      });
  });

  it("lets no slow bank, and none with a long queue, hold up the others", async () => {
    const others = Array.from({ length: 12 }, (_, i) => `other-${i}`);
    await link("slow", "busy", ...others);
    await notify("slow", { createdAt: ago(120 * MINUTE) });
    for (let i = 0; i < 60; i += 1)
      await notify("busy", {
        id: `event-busy-${i}`,
        createdAt: ago(60 * MINUTE + i),
      });
    for (const bank of others) await notify(bank);
    const plaid = gate();
    const { synced, task } = buildJob({ slow: () => plaid.opened });

    const run = task();
    await until(async () => {
      const states = await Promise.all(others.map(eventOf));
      return states.every(({ status }) => status === "completed");
    });
    expect(await eventOf("slow")).toMatchObject({ status: "processing" });
    expect(synced.filter((bank) => bank === "busy")).toHaveLength(1);

    plaid.open();
    await run;
    expect(await eventOf("slow")).toMatchObject({ status: "completed" });
    expect(await staged()).toEqual(
      ["slow", "busy", ...others].map((bank) => `charge-${bank}`).sort(),
    );
  });
});
