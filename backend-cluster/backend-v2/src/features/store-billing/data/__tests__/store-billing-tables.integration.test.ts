import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";
import { closePool } from "@/drizzle/__tests__/close-pool";
import type { DbExecutor } from "@/drizzle/drizzle";
import { SubscriptionTier } from "@/features/stripe/service/stripe";
import { BillingIdentityPostgresModel } from "../billing-identity-model";
import { StoreBillingEventPostgresModel } from "../store-billing-event-model";
import { storeSubscriptions } from "../store-subscription-model/schema";
import {
  StoreEnvironment,
  StoreProvider,
  StoreSubscriptionPostgresModel,
  StoreSubscriptionStatus,
  type UpsertStoreSubscriptionInput,
} from "../store-subscription-model";

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const FIRST_STORE_BILLING_MIGRATION = "0027_store_billing";

/** The migrations already on production, without this feature's. */
function migrationsBeforeStoreBilling() {
  const folder = mkdtempSync(join(tmpdir(), "migrations-"));
  cpSync(MIGRATIONS, folder, { recursive: true });
  const journalPath = join(folder, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const end = journal.entries.findIndex(
    (entry: { tag: string }) => entry.tag === FIRST_STORE_BILLING_MIGRATION,
  );
  expect(end).toBeGreaterThan(0);
  journal.entries = journal.entries.slice(0, end);
  writeFileSync(journalPath, JSON.stringify(journal));
  return folder;
}

async function applyTo(connectionString: string, folder: string) {
  const client = new Client({ connectionString });
  await client.connect();
  await migrate(drizzle(client), { migrationsFolder: folder });
  await client.end();
}

async function tables(pool: Pool) {
  const { rows } = await pool.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
  );
  return rows.map((row) => row.tablename);
}

const T1 = new Date("2026-11-01T10:00:00Z");
const T2 = new Date("2026-11-01T11:00:00Z");

function purchase(
  overrides: Partial<UpsertStoreSubscriptionInput> = {},
): UpsertStoreSubscriptionInput {
  return {
    userId: "user-a",
    provider: StoreProvider.APP_STORE,
    environment: StoreEnvironment.PRODUCTION,
    externalId: "original-transaction",
    replacedById: null,
    productId: "io.beancount.premium.monthly",
    basePlanId: null,
    tier: SubscriptionTier.PREMIUM,
    cycle: "month",
    providerStatus: "1",
    status: StoreSubscriptionStatus.ACTIVE,
    accessEndsAt: new Date("2026-12-01T10:00:00Z"),
    willRenew: true,
    pendingProductId: null,
    acknowledgedAt: null,
    revokedAt: null,
    providerUpdatedAt: T1,
    lastVerifiedAt: T1,
    ...overrides,
  };
}

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: DbExecutor;
const subscriptions = new StoreSubscriptionPostgresModel();
const events = new StoreBillingEventPostgresModel();
const identities = new BillingIdentityPostgresModel();

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);

  const previous = migrationsBeforeStoreBilling();
  await applyTo(container.getConnectionUri(), previous);
  rmSync(previous, { recursive: true });
  expect(await tables(pool)).not.toContain("store_subscriptions");
  await applyTo(container.getConnectionUri(), MIGRATIONS);
}, 120_000);

afterAll(async () => {
  await closePool(pool);
  await container?.stop();
});

beforeEach(async () => {
  await pool.query(
    "TRUNCATE store_subscriptions, store_billing_events, billing_identities",
  );
});

describe("the store billing migration", () => {
  it("applies on top of the migrations already on production", async () => {
    expect(await tables(pool)).toEqual(
      expect.arrayContaining([
        "paid_customers",
        "store_subscriptions",
        "store_billing_events",
        "billing_identities",
      ]),
    );
  });

  it("applies to an empty database", async () => {
    await pool.query("CREATE DATABASE fresh");
    const uri = new URL(container.getConnectionUri());
    uri.pathname = "/fresh";
    await applyTo(uri.toString(), MIGRATIONS);

    const fresh = new Pool({ connectionString: uri.toString() });
    expect(await tables(fresh)).toContain("store_subscriptions");
    await fresh.end();
  });
});

describe("store_subscriptions", () => {
  it("reads an account's rows by creation time then ID", async () => {
    await db.insert(storeSubscriptions).values([
      { ...purchase({ externalId: "newer" }), id: "ssub_0", createdAt: T2 },
      { ...purchase({ externalId: "older-b" }), id: "ssub_b", createdAt: T1 },
      { ...purchase({ externalId: "older-a" }), id: "ssub_a", createdAt: T1 },
    ]);

    expect(
      (await subscriptions.findByUserId(db, "user-a")).map(({ id }) => id),
    ).toEqual(["ssub_a", "ssub_b", "ssub_0"]);
  });

  it("never stores one purchase for two accounts", async () => {
    const owned = await subscriptions.upsert(db, purchase());
    const again = await subscriptions.upsert(
      db,
      purchase({ userId: "user-b", providerUpdatedAt: T2 }),
    );

    expect(again.id).toBe(owned.id);
    expect(again.userId).toBe("user-a");
    expect(await subscriptions.findByUserId(db, "user-b")).toEqual([]);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS count FROM store_subscriptions",
    );
    expect(rows).toEqual([{ count: 1 }]);
  });

  it("refuses a second row for a purchase at the database", async () => {
    await subscriptions.upsert(db, purchase());
    await expect(
      pool.query(
        `INSERT INTO store_subscriptions
           (id, user_id, provider, environment, external_id, product_id,
            provider_status, status, provider_updated_at, last_verified_at)
         VALUES ('ssub_other', 'user-b', 'APP_STORE', 'PRODUCTION',
           'original-transaction', 'p', '1', 'ACTIVE', now(), now())`,
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("keeps sandbox and production purchases apart", async () => {
    await subscriptions.upsert(db, purchase());
    const sandbox = await subscriptions.upsert(
      db,
      purchase({ environment: StoreEnvironment.SANDBOX, userId: "user-b" }),
    );

    expect(sandbox.userId).toBe("user-b");
  });

  it("gives an unclaimed purchase to the first account that presents it", async () => {
    await subscriptions.upsert(db, purchase({ userId: null }));
    const claimed = await subscriptions.upsert(
      db,
      purchase({ userId: "user-b", providerUpdatedAt: T2 }),
    );

    expect(claimed.userId).toBe("user-b");
  });

  it("lets newer state replace older state", async () => {
    await subscriptions.upsert(db, purchase());
    const newer = await subscriptions.upsert(
      db,
      purchase({
        status: StoreSubscriptionStatus.GRACE,
        willRenew: false,
        providerUpdatedAt: T2,
      }),
    );

    expect(newer).toMatchObject({
      status: StoreSubscriptionStatus.GRACE,
      willRenew: false,
      providerUpdatedAt: T2,
    });
  });

  it("ignores a stale event and returns the state already stored", async () => {
    await subscriptions.upsert(db, purchase({ providerUpdatedAt: T2 }));
    const stale = await subscriptions.upsert(
      db,
      purchase({
        status: StoreSubscriptionStatus.EXPIRED,
        providerUpdatedAt: T1,
      }),
    );

    expect(stale).toMatchObject({
      status: StoreSubscriptionStatus.ACTIVE,
      providerUpdatedAt: T2,
    });
  });

  it("finds a purchase only under its own provider and environment", async () => {
    const stored = await subscriptions.upsert(db, purchase());
    const key = {
      provider: StoreProvider.APP_STORE,
      environment: StoreEnvironment.PRODUCTION,
      externalId: "original-transaction",
    };

    expect(await subscriptions.find(db, key)).toEqual(stored);
    expect(
      await subscriptions.find(db, {
        ...key,
        environment: StoreEnvironment.SANDBOX,
      }),
    ).toBeNull();
  });

  it("claims an unclaimed purchase without touching its state", async () => {
    await subscriptions.upsert(
      db,
      purchase({ userId: null, providerUpdatedAt: T2, willRenew: false }),
    );
    const key = {
      provider: StoreProvider.APP_STORE,
      environment: StoreEnvironment.PRODUCTION,
      externalId: "original-transaction",
    };

    const claimed = await subscriptions.claim(db, key, "user-b");

    expect(claimed).toMatchObject({
      userId: "user-b",
      willRenew: false,
      providerUpdatedAt: T2,
    });
    expect(await subscriptions.claim(db, key, "user-c")).toBeNull();
    expect((await subscriptions.find(db, key))?.userId).toBe("user-b");
  });

  it("releases a deleted account's purchases and leaves others' alone", async () => {
    await subscriptions.upsert(db, purchase({ userId: "user-a" }));
    await subscriptions.upsert(
      db,
      purchase({ userId: "user-a", externalId: "second-transaction" }),
    );
    await subscriptions.upsert(
      db,
      purchase({ userId: "user-b", externalId: "third-transaction" }),
    );

    await subscriptions.releaseByUserId(db, "user-a");

    expect(await subscriptions.findByUserId(db, "user-a")).toEqual([]);
    expect(await subscriptions.findByUserId(db, "user-b")).toHaveLength(1);
    const released = await subscriptions.find(db, {
      provider: StoreProvider.APP_STORE,
      environment: StoreEnvironment.PRODUCTION,
      externalId: "original-transaction",
    });
    expect(released).toMatchObject({ userId: null, willRenew: true });
  });

  it("records a repeat read at the same provider time as a verification", async () => {
    await subscriptions.upsert(db, purchase());
    const verified = await subscriptions.upsert(
      db,
      purchase({ lastVerifiedAt: T2 }),
    );

    expect(verified.lastVerifiedAt).toEqual(T2);
  });

  const playKey = {
    provider: StoreProvider.GOOGLE_PLAY,
    environment: StoreEnvironment.SANDBOX,
    externalId: "old-purchase-token",
  };
  const playPurchase = (
    overrides: Partial<UpsertStoreSubscriptionInput> = {},
  ) =>
    purchase({
      ...playKey,
      productId: "premium",
      basePlanId: "monthly",
      providerStatus: "SUBSCRIPTION_STATE_ACTIVE",
      ...overrides,
    });

  it("marks a replaced Google purchase once, and a later read never undoes it (D6)", async () => {
    await subscriptions.upsert(db, playPurchase());
    const newer = await subscriptions.upsert(
      db,
      playPurchase({ externalId: "new-purchase-token" }),
    );
    const other = await subscriptions.upsert(
      db,
      playPurchase({ externalId: "third-purchase-token" }),
    );

    await subscriptions.markReplaced(db, playKey, newer.id);
    await subscriptions.markReplaced(db, playKey, other.id);
    const reread = await subscriptions.upsert(
      db,
      playPurchase({
        status: StoreSubscriptionStatus.EXPIRED,
        providerUpdatedAt: T2,
        lastVerifiedAt: T2,
      }),
    );

    expect(reread).toMatchObject({
      replacedById: newer.id,
      status: StoreSubscriptionStatus.EXPIRED,
    });
    // A purchase never replaces itself.
    await subscriptions.markReplaced(
      db,
      { ...playKey, externalId: "new-purchase-token" },
      newer.id,
    );
    expect(
      (
        await subscriptions.find(db, {
          ...playKey,
          externalId: "new-purchase-token",
        })
      )?.replacedById,
    ).toBeNull();
  });

  it("keeps the first acknowledgement through later reads and calls", async () => {
    await subscriptions.upsert(db, playPurchase());

    const acknowledged = await subscriptions.markAcknowledged(db, playKey, T1);
    const again = await subscriptions.markAcknowledged(db, playKey, T2);
    const reread = await subscriptions.upsert(
      db,
      playPurchase({ providerUpdatedAt: T2, lastVerifiedAt: T2 }),
    );

    expect(acknowledged?.acknowledgedAt).toEqual(T1);
    expect(again?.acknowledgedAt).toEqual(T1);
    expect(reread.acknowledgedAt).toEqual(T1);
    expect(
      await subscriptions.markAcknowledged(
        db,
        { ...playKey, externalId: "missing" },
        T1,
      ),
    ).toBeNull();
  });
});

describe("store_subscriptions reconciliation reads (ADR 001 D12)", () => {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const NOW = new Date("2026-11-10T12:00:00Z");
  const from = (offset: number) => new Date(NOW.getTime() + offset);
  const LONG_AGO = from(-5 * DAY);
  const due = {
    kind: "due" as const,
    changedSince: from(-2 * HOUR),
    endsFrom: from(-48 * HOUR),
    endsTo: from(48 * HOUR),
  };

  /** A stored purchase last written at `updatedAt`. */
  async function stored(
    externalId: string,
    overrides: Partial<UpsertStoreSubscriptionInput> = {},
    updatedAt = LONG_AGO,
  ) {
    const row = await subscriptions.upsert(
      db,
      purchase({ externalId, accessEndsAt: from(20 * DAY), ...overrides }),
    );
    // The column is a timestamp without a zone, written as UTC wall time.
    await pool.query(
      "UPDATE store_subscriptions SET updated_at = $1 WHERE id = $2",
      [updatedAt.toISOString(), row.id],
    );
    return { ...row, updatedAt };
  }

  const read = async (
    scope: Parameters<typeof subscriptions.findForReconciliation>[1],
  ) =>
    (
      await subscriptions.findForReconciliation(db, scope, {
        afterId: null,
        limit: 100,
      })
    )
      .map((row) => row.externalId)
      .sort();

  it("finds what the hourly run, the daily sweep and support each re-read", async () => {
    await stored("changed", {}, from(-HOUR));
    await stored("ending", { accessEndsAt: from(30 * HOUR) });
    await stored("ended", { accessEndsAt: from(-30 * HOUR) });
    await stored("quiet");
    await stored("on-hold", {
      status: StoreSubscriptionStatus.ON_HOLD,
      accessEndsAt: from(-10 * DAY),
    });
    await stored("expired", {
      status: StoreSubscriptionStatus.EXPIRED,
      accessEndsAt: from(-10 * DAY),
    });
    await stored("revoked", {
      status: StoreSubscriptionStatus.REVOKED,
      accessEndsAt: from(-10 * DAY),
    });
    const google = { provider: StoreProvider.GOOGLE_PLAY };
    await stored("unacknowledged", google);
    await stored("pending", {
      ...google,
      status: StoreSubscriptionStatus.PENDING,
      accessEndsAt: null,
    });
    await stored("acknowledged", { ...google, acknowledgedAt: T1 });
    await stored("another-account", { userId: "user-b" });
    const successor = await stored("successor");
    await stored("replaced", { accessEndsAt: from(30 * HOUR) });
    await subscriptions.markReplaced(
      db,
      {
        provider: StoreProvider.APP_STORE,
        environment: StoreEnvironment.PRODUCTION,
        externalId: "replaced",
      },
      successor.id,
    );
    await pool.query(
      "UPDATE store_subscriptions SET updated_at = $1 WHERE external_id = 'replaced'",
      [LONG_AGO.toISOString()],
    );

    expect(await read(due)).toEqual([
      "changed",
      "ended",
      "ending",
      "pending",
      "unacknowledged",
    ]);
    expect(await read({ kind: "active" })).toEqual([
      "acknowledged",
      "another-account",
      "changed",
      "ended",
      "ending",
      "on-hold",
      "pending",
      "quiet",
      "successor",
      "unacknowledged",
    ]);
    expect(await read({ kind: "account", userId: "user-b" })).toEqual([
      "another-account",
    ]);
    expect(await read({ kind: "account", userId: "user-a" })).toEqual([
      "acknowledged",
      "changed",
      "ended",
      "ending",
      "expired",
      "on-hold",
      "pending",
      "quiet",
      "revoked",
      "successor",
      "unacknowledged",
    ]);
  });

  it("pages through rows in id order after the last one read", async () => {
    for (const n of [1, 2, 3, 4, 5]) await stored(`purchase-${n}`);

    const pages = [];
    let afterId: string | null = null;
    for (;;) {
      const page = await subscriptions.findForReconciliation(
        db,
        { kind: "active" },
        { afterId, limit: 2 },
      );
      pages.push(page.map((row) => row.id));
      if (page.length < 2) break;
      afterId = page[page.length - 1].id;
    }

    expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
    const ids = pages.flat();
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(5);
  });

  it("records a verification without touching updated_at, so a confirmed row falls due no sooner", async () => {
    const row = await stored("verified", {}, from(-3 * HOUR));
    const key = {
      provider: row.provider,
      environment: row.environment,
      externalId: row.externalId,
    };

    await subscriptions.markVerified(db, key, NOW);

    expect(await subscriptions.find(db, key)).toEqual({
      ...row,
      lastVerifiedAt: NOW,
    });
    expect(await read(due)).toEqual([]);
  });
});

describe("store_billing_events", () => {
  const event = {
    provider: StoreProvider.GOOGLE_PLAY,
    environment: StoreEnvironment.PRODUCTION,
    externalEventId: "message-1",
  };

  it("records a redelivered notification once", async () => {
    const first = await events.record(db, event);
    const redelivery = await events.record(db, event);

    expect(first.isNew).toBe(true);
    expect(redelivery.isNew).toBe(false);
    expect(redelivery.event.id).toBe(first.event.id);
    await expect(
      pool.query(
        `INSERT INTO store_billing_events
           (id, provider, environment, external_event_id)
         VALUES ('sbev_other', 'GOOGLE_PLAY', 'PRODUCTION', 'message-1')`,
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("keeps the same event ID apart across providers and environments", async () => {
    await events.record(db, event);
    const sandbox = await events.record(db, {
      ...event,
      environment: StoreEnvironment.SANDBOX,
    });
    const apple = await events.record(db, {
      ...event,
      provider: StoreProvider.APP_STORE,
    });

    expect([sandbox.isNew, apple.isNew]).toEqual([true, true]);
  });

  it("counts attempts, and clears the error once processed", async () => {
    const { event: recorded } = await events.record(db, event);
    await events.markFailed(db, recorded.id, "store read timed out");

    const failed = await events.record(db, event);
    expect(failed.event).toMatchObject({
      attempts: 1,
      lastError: "store read timed out",
      processedAt: null,
    });

    await events.markProcessed(db, recorded.id);
    const processed = await events.record(db, event);
    expect(processed.event).toMatchObject({ attempts: 2, lastError: null });
    expect(processed.event.processedAt).toBeInstanceOf(Date);
  });

  it("deletes the events received before a cutoff, payloads and all, and keeps the rest", async () => {
    const old = await events.record(db, {
      ...event,
      externalEventId: "old",
      payload: { kind: "SUBSCRIPTION_RENEWED" },
    });
    await events.record(db, {
      ...event,
      externalEventId: "recent",
      payload: { kind: "SUBSCRIPTION_RENEWED" },
    });
    await pool.query(
      "UPDATE store_billing_events SET received_at = $1 WHERE id = $2",
      ["2026-08-01T00:00:00.000Z", old.event.id],
    );

    expect(
      await events.deleteReceivedBefore(db, new Date("2026-09-01T00:00:00Z")),
    ).toBe(1);

    const { rows } = await pool.query(
      "SELECT external_event_id, payload FROM store_billing_events",
    );
    expect(rows).toEqual([
      {
        external_event_id: "recent",
        payload: { kind: "SUBSCRIPTION_RENEWED" },
      },
    ]);
  });
});

describe("billing_identities", () => {
  it("returns the same identifiers on every read", async () => {
    const first = await identities.findOrCreate(db, "user-a");
    const second = await identities.findOrCreate(db, "user-a");

    expect(second).toEqual(first);
  });

  it("creates one identity when two requests race", async () => {
    const [first, second] = await Promise.all([
      identities.findOrCreate(db, "user-a"),
      identities.findOrCreate(db, "user-a"),
    ]);

    expect(second.appleAppAccountToken).toBe(first.appleAppAccountToken);
  });

  it("finds the account a StoreKit token names", async () => {
    const identity = await identities.findOrCreate(db, "user-a");

    expect(
      await identities.findByAppleToken(db, identity.appleAppAccountToken),
    ).toEqual(identity);
    expect(
      await identities.findByAppleToken(
        db,
        identity.appleAppAccountToken.toUpperCase(),
      ),
    ).toEqual(identity);
    expect(
      await identities.findByAppleToken(
        db,
        "00000000-0000-4000-8000-000000000000",
      ),
    ).toBeNull();
    // Postgres refuses a malformed UUID; the model answers "no one".
    expect(await identities.findByAppleToken(db, "not-a-uuid")).toBeNull();
  });

  it("finds the account a Play Billing account ID names", async () => {
    const identity = await identities.findOrCreate(db, "user-a");
    await identities.findOrCreate(db, "user-b");

    expect(
      await identities.findByGoogleAccountId(
        db,
        identity.googleObfuscatedAccountId,
      ),
    ).toEqual(identity);
    expect(await identities.findByGoogleAccountId(db, "unknown")).toBeNull();
  });

  it("forgets a deleted account's identifiers, and only that account's", async () => {
    const deleted = await identities.findOrCreate(db, "user-a");
    const kept = await identities.findOrCreate(db, "user-b");

    await identities.deleteByUserId(db, "user-a");

    expect(
      await identities.findByAppleToken(db, deleted.appleAppAccountToken),
    ).toBeNull();
    expect(
      await identities.findByAppleToken(db, kept.appleAppAccountToken),
    ).toEqual(kept);
  });

  it("gives each account its own identifiers within the stores' limits", async () => {
    const a = await identities.findOrCreate(db, "user-a");
    const b = await identities.findOrCreate(db, "user-b");

    expect(a.appleAppAccountToken).not.toBe(b.appleAppAccountToken);
    expect(a.googleObfuscatedAccountId).not.toBe(b.googleObfuscatedAccountId);
    expect(a.appleAppAccountToken).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(a.googleObfuscatedAccountId.length).toBeLessThanOrEqual(64);
  });
});
