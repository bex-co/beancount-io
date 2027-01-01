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
import { AuditEventPostgresModel } from "@/features/audit/data/audit-event-model";
import { auditEvents } from "@/features/audit/data/audit-event-model/schema";
import { UserPostgresModel } from "@/features/auth/data/user-model";
import { users } from "@/features/auth/data/user-model/schema";
import { PlaidAccountPostgresModel } from "@/features/plaid/data/plaid-account-model";
import { plaidAccounts } from "@/features/plaid/data/plaid-account-model/schema";
import { PlaidItemPostgresModel } from "@/features/plaid/data/plaid-item-model";
import { plaidItems } from "@/features/plaid/data/plaid-item-model/schema";
import { PlaidSyncLogPostgresModel } from "@/features/plaid/data/plaid-sync-log-model";
import { PlaidTransactionPostgresModel } from "@/features/plaid/data/plaid-transaction-model";
import { plaidTransactions } from "@/features/plaid/data/plaid-transaction-model/schema";
import { plaidWebhookEvents } from "@/features/plaid/data/plaid-webhook-event-model/schema";
import { GiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import { buildServiceLayer, type AppLayers } from "@/foundation/composition";
import { FavaApiError } from "@/foundation/fava";
import { createPlaidWebhookProcessorJob } from "@/scheduler/jobs/plaid-webhook-processor-job";
import { setAuditSink } from "@/server/api/audit";
import type { Identity } from "@/server/api/identity";

/**
 * A user who takes our access away at Plaid, and is no administrator of the
 * ledger any more (w31-routine/764), against PostgreSQL. The services, the
 * authorization decision with its sources, the audit trail and the job that
 * works on the notifications are the shipped ones. What the ledger service and
 * Gitea answer is not, and nothing calls Plaid.
 */

jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (token: string) => token,
}));
const mockRepoGet = jest.fn();
jest.mock("@/features/gitea/service/gitea-client-factory", () => ({
  createGiteaClient: () => ({ repos: { repoGet: mockRepoGet } }),
}));

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const LEDGER_ID = "owner/ledger";
const LEDGER_REPO_ID = 42;
const ME = "user_me";
const OTHER_USER = "user_other";
const me: Identity = {
  userId: ME,
  method: "session",
  scopes: new Set(),
};

/** Every bank, all in one ledger, with its accounts. */
const BANKS = {
  bank: { userId: ME, accounts: ["checking", "savings"] },
  second: { userId: ME, accounts: ["second-checking"] },
  theirs: { userId: OTHER_USER, accounts: ["their-checking"] },
};
const ALL_ACCOUNTS = ["checking", "savings", "second-checking"];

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
  setAuditSink(undefined);
  await closePool(pool);
  await container?.stop();
}, 60_000);

/** What the ledger service and Gitea answer. */
let ledger: {
  exists: boolean;
  /** What the user may do in it, or nothing when they are no member. */
  permissions: { admin: boolean; push: boolean; pull: boolean } | null;
};
let written: Promise<void>[];

beforeEach(async () => {
  await db.execute(
    sql`truncate ${plaidItems}, ${plaidWebhookEvents}, ${auditEvents}, ${users} cascade`,
  );
  await db.insert(users).values(
    [ME, OTHER_USER].map((id) => ({
      id,
      email: `${id}@example.com`,
      ledger_username: id,
      ledger_password: "fixture",
    })),
  );
  for (const [id, { userId, accounts }] of Object.entries(BANKS)) {
    await db.insert(plaidItems).values({
      id,
      userId,
      ledgerRepoId: LEDGER_REPO_ID,
      itemId: `item-${id}`,
      accessToken: id,
      institutionId: "ins_fixture",
      institutionName: "Example Bank",
    });
    for (const accountId of accounts) {
      const account = await new PlaidAccountPostgresModel().create(db, {
        plaidItemId: id,
        accountId,
        accountName: accountId,
        accountType: "depository",
      });
      await db.insert(plaidTransactions).values(
        [false, true].map((syncedToLedger) => ({
          id: `${accountId}-${syncedToLedger}`,
          plaidAccountId: account.id,
          transactionId: `${accountId}-${syncedToLedger}`,
          date: "2026-12-31",
          amount: "1.00",
          name: accountId,
          syncedToLedger,
        })),
      );
    }
  }

  ledger = {
    exists: true,
    permissions: { admin: true, push: true, pull: true },
  };
  mockRepoGet.mockImplementation(async () => {
    if (!ledger.exists || !ledger.permissions) throw { status: 404 };
    return { data: { id: LEDGER_REPO_ID, permissions: ledger.permissions } };
  });
  written = [];
  setAuditSink((event) => {
    const write = new AuditEventPostgresModel().create(db, {
      ...event,
      id: `audit-${written.length}`,
    });
    written.push(write);
    return write;
  });
});

function buildServer() {
  const getLedger = async () => {
    if (!ledger.exists) throw new FavaApiError("missing", 404);
    return {
      data: {
        success: true,
        data: { id: LEDGER_REPO_ID, full_name: LEDGER_ID },
      },
    };
  };
  const models = {
    user: new UserPostgresModel(),
    plaidItem: new PlaidItemPostgresModel(),
    plaidAccount: new PlaidAccountPostgresModel(),
    plaidTransaction: new PlaidTransactionPostgresModel(),
    plaidSyncLog: new PlaidSyncLogPostgresModel(),
  };
  const layers = {
    database: { db, models },
    clients: {
      // Neither it nor the ledger service can do more: any other call to
      // them, a write to the ledger included, fails the notification.
      plaidClient: {},
      favaClientFactory: {
        getAdminClient: () => ({
          ledgers: { getLedger },
          admin: { getLedgerByRepoId: getLedger },
        }),
      },
      giteaClientFactory: new GiteaClientFactory(
        models as never,
        db as never,
        config,
      ),
    },
  } as unknown as AppLayers;
  layers.services = buildServiceLayer({
    ...layers,
    config: {
      ...config,
      tempAssetS3: { ...config.tempAssetS3, region: "us-east-1" },
    },
  });
  const { task } = createPlaidWebhookProcessorJob(layers, config);
  return { services: layers.services, run: task };
}

/** A notification of Plaid's as the receiver stores it once it is verified. */
const receive = (webhookCode: string, body: object = {}, bank = "bank") =>
  db.insert(plaidWebhookEvents).values({
    id: "event",
    webhookType: "ITEM",
    webhookCode,
    itemId: `item-${bank}`,
    rawBody: JSON.stringify(body),
  });

const event = async () => (await db.select().from(plaidWebhookEvents))[0];
const banks = async () =>
  (await db.select().from(plaidItems)).map(({ id }) => id).sort();
const accounts = async () =>
  (await db.select().from(plaidAccounts))
    .map(({ accountId }) => accountId)
    .sort();
/** The accounts of which transactions are kept, each with both of its own. */
const accountsWithTransactions = async () => {
  const names = (await db.select().from(plaidTransactions)).map((t) => t.name);
  return [...new Set(names)]
    .filter((name) => names.filter((other) => other === name).length === 2)
    .sort();
};
const audited = async () => {
  await Promise.all(written);
  return db
    .select({
      op: auditEvents.op,
      userId: auditEvents.userId,
      method: auditEvents.method,
      ledgerId: auditEvents.ledgerId,
      outcome: auditEvents.outcome,
    })
    .from(auditEvents);
};

const APPLIED = { status: "completed", errorMessage: null };
const WRITER = { admin: false, push: true, pull: true };

describe.each([
  ["is still an administrator of the ledger", async () => undefined, LEDGER_ID],
  [
    "may only write to the ledger now",
    async () => {
      ledger.permissions = WRITER;
    },
    LEDGER_ID,
  ],
  [
    "is no member of the ledger any more",
    async () => {
      ledger.permissions = null;
    },
    LEDGER_ID,
  ],
  [
    "linked it to a ledger that is gone",
    async () => {
      ledger.exists = false;
    },
    String(LEDGER_REPO_ID),
  ],
  [
    "is gone",
    async () => {
      await db.delete(users).where(eq(users.id, ME));
    },
    LEDGER_ID,
  ],
])("access is taken away by a user who %s", (_who, arrange, ledgerId) => {
  const REVOKED = {
    op: "bank.webhook.access.revoke",
    userId: ME,
    method: "plaid_webhook",
    ledgerId,
    outcome: "allowed",
  };

  it("USER_PERMISSION_REVOKED removes that bank and no other", async () => {
    await arrange();
    await receive("USER_PERMISSION_REVOKED");

    await buildServer().run();

    expect(await event()).toMatchObject(APPLIED);
    expect(await banks()).toEqual(["second", "theirs"]);
    expect(await accounts()).toEqual(["second-checking", "their-checking"]);
    expect(await accountsWithTransactions()).toEqual(await accounts());
    expect(await audited()).toEqual([REVOKED]);
  });

  it("USER_ACCOUNT_REVOKED removes that account and no other", async () => {
    await arrange();
    await receive("USER_ACCOUNT_REVOKED", { account_id: "savings" });

    await buildServer().run();

    expect(await event()).toMatchObject(APPLIED);
    expect(await banks()).toEqual(Object.keys(BANKS));
    expect(await accounts()).toEqual([
      "checking",
      "second-checking",
      "their-checking",
    ]);
    expect(await accountsWithTransactions()).toEqual(await accounts());
    expect(await audited()).toEqual([REVOKED]);
  });
});

describe("for a user who may only write to the ledger now", () => {
  beforeEach(() => {
    ledger.permissions = WRITER;
  });

  it.each(["second-checking", "their-checking", "unknown"])(
    "a notification for one bank does not remove the account %s",
    async (accountId) => {
      await receive("USER_ACCOUNT_REVOKED", { account_id: accountId });

      await buildServer().run();

      expect(await banks()).toEqual(Object.keys(BANKS));
      expect(await accounts()).toEqual(
        [...ALL_ACCOUNTS, "their-checking"].sort(),
      );
    },
  );

  it.each([
    [
      "ERROR",
      { error: { error_code: "ITEM_LOGIN_REQUIRED", error_message: "x" } },
    ],
    ["ITEM_LOGIN_REQUIRED", {}],
    ["PENDING_DISCONNECT", {}],
    ["PENDING_EXPIRATION", {}],
    ["LOGIN_REPAIRED", {}],
  ])("%s is still refused", async (webhookCode, body) => {
    await db
      .update(plaidItems)
      .set({ status: "disabled", errorCode: "BEFORE" })
      .where(eq(plaidItems.id, "bank"));
    const before = await db.select().from(plaidItems);
    await receive(webhookCode, body);

    await buildServer().run();

    expect(await event()).toMatchObject({ status: "failed", attempts: 1 });
    expect(await db.select().from(plaidItems)).toEqual(before);
    expect(await audited()).toEqual([
      expect.objectContaining({
        op: "bank.webhook.item.apply",
        outcome: "denied",
      }),
    ]);
  });

  it("the user still cannot unlink, sync, import or discard anything", async () => {
    const { plaidItem, plaidSync } = buildServer().services;
    const refused = { category: "NOT_FOUND" };

    await expect(
      plaidItem.unlinkItem(me, "bank", LEDGER_ID),
    ).rejects.toMatchObject(refused);
    await expect(
      plaidSync.syncItemTransactions(me, "bank", "manual", LEDGER_ID, false),
    ).rejects.toMatchObject(refused);
    await expect(
      plaidSync.deleteTransactions(me, LEDGER_ID, ["savings-false"]),
    ).rejects.toMatchObject(refused);

    expect(await banks()).toEqual(Object.keys(BANKS));
    expect(await accountsWithTransactions()).toEqual(
      [...ALL_ACCOUNTS, "their-checking"].sort(),
    );
  });
});
