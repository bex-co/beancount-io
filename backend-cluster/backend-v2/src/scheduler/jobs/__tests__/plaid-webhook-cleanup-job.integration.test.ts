import "reflect-metadata";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import type { AppConfig } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import type { DbExecutor } from "@/drizzle/drizzle";
import { PlaidWebhookEventPostgresModel } from "@/features/plaid/data/plaid-webhook-event-model";
import { plaidWebhookEvents } from "@/features/plaid/data/plaid-webhook-event-model/schema";
import type { AppLayers } from "@/foundation/composition";
import { createPlaidWebhookCleanupJob } from "../plaid-webhook-cleanup-job";

/**
 * How long Plaid's notifications, which hold its raw messages, are kept
 * (w31-routine/754), against PostgreSQL.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: DbExecutor;

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, {
    migrationsFolder: join(process.cwd(), "src/drizzle/migrations"),
  });
}, 120_000);

afterAll(async () => {
  await closePool(pool);
  await container?.stop();
}, 60_000);

const ago = (ms: number) => new Date(Date.now() - ms);

/** An event that came in a month ago and was last worked on at `touched`. */
const store = (
  id: string,
  touched: Date,
  fields: Partial<typeof plaidWebhookEvents.$inferInsert>,
) =>
  db.insert(plaidWebhookEvents).values({
    id,
    webhookType: "TRANSACTIONS",
    webhookCode: "SYNC_UPDATES_AVAILABLE",
    itemId: `item-${id}`,
    rawBody: "{}",
    createdAt: ago(30 * DAY),
    receivedAt: ago(30 * DAY),
    updatedAt: touched,
    ...fields,
  });

const kept = async () =>
  (
    await db
      .select({ id: plaidWebhookEvents.id })
      .from(plaidWebhookEvents)
      .orderBy(asc(plaidWebhookEvents.id))
  ).map(({ id }) => id);

const { task } = createPlaidWebhookCleanupJob(
  {
    get database() {
      return { db };
    },
  } as unknown as AppLayers,
  {} as AppConfig,
);

beforeEach(() => db.delete(plaidWebhookEvents));

it("removes what was given up after 14 days, and what was done after 3", async () => {
  const givenUp = { status: "failed", attempts: 5 };
  await store("given-up-13-days", ago(14 * DAY - HOUR), givenUp);
  await store("given-up-14-days", ago(14 * DAY + HOUR), givenUp);
  for (const [id, processedAt] of [
    ["done-2-days", ago(3 * DAY - HOUR)],
    ["done-3-days", ago(3 * DAY + HOUR)],
  ] as const)
    await store(id, processedAt, { status: "completed", processedAt });

  await task();

  expect(await kept()).toEqual(["done-2-days", "given-up-13-days"]);
});

it("keeps what says when a bank's access ends until after that day", async () => {
  for (const [days, webhookCode] of [
    [13, "PENDING_DISCONNECT"],
    [13, "PENDING_EXPIRATION"],
    [13, "CONSENT_UPDATED"],
    [13, "LOGIN_REPAIRED"],
    [15, "PENDING_DISCONNECT"],
    [15, "CONSENT_UPDATED"],
  ] as const) {
    const processedAt = ago(days * DAY);
    await store(`${webhookCode}-${days}`, processedAt, {
      webhookType: "ITEM",
      webhookCode,
      status: "completed",
      processedAt,
    });
  }

  await task();

  expect(await kept()).toEqual([
    "CONSENT_UPDATED-13",
    "PENDING_DISCONNECT-13",
    "PENDING_EXPIRATION-13",
  ]);
});

it("keeps what is not over, however old", async () => {
  const old = ago(20 * DAY);
  await store("pending", old, { status: "pending" });
  await store("to-be-tried-again", old, { status: "failed", attempts: 4 });
  for (const webhookCode of ["USER_PERMISSION_REVOKED", "USER_ACCOUNT_REVOKED"])
    await store(webhookCode, old, {
      webhookType: "ITEM",
      webhookCode,
      status: "failed",
      attempts: 9,
    });

  await task();

  expect(await kept()).toHaveLength(4);
});

it.each(["ERROR", "ITEM_LOGIN_REQUIRED", "LOGIN_REPAIRED", "BANK_REPAIRED"])(
  "keeps %s until it is applied, however often it failed",
  async (webhookCode) => {
    const old = ago(20 * DAY);
    await store(webhookCode, old, {
      webhookType: webhookCode === "BANK_REPAIRED" ? "TRANSACTIONS" : "ITEM",
      webhookCode,
      status: "failed",
      attempts: 9,
    });
    await task();
    expect(await kept()).toEqual([webhookCode]);

    await db
      .update(plaidWebhookEvents)
      .set({ status: "completed", processedAt: ago(4 * DAY) });
    await task();
    expect(await kept()).toEqual([]);
  },
);

it("removes one that a restart cut off and that is too old to be taken up", async () => {
  await store("cut-off", ago(29 * DAY), {
    webhookType: "ITEM",
    webhookCode: "PENDING_DISCONNECT",
    status: "processing",
  });
  // The processor gives it up at its next run, and it is kept from then on.
  expect(
    await new PlaidWebhookEventPostgresModel().getPendingEvents(db),
  ).toEqual([]);
  await task();
  expect(await kept()).toEqual(["cut-off"]);

  await db.update(plaidWebhookEvents).set({ updatedAt: ago(15 * DAY) });
  await task();
  expect(await kept()).toEqual([]);
});
