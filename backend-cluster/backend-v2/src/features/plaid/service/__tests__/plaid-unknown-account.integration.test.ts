import "reflect-metadata";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { asc, desc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { graphql } from "graphql";
import { Pool } from "pg";
import { buildSchema } from "type-graphql";
import type { AppConfig } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { PlaidAccountPostgresModel } from "@/features/plaid/data/plaid-account-model";
import { plaidAccounts } from "@/features/plaid/data/plaid-account-model/schema";
import { PlaidItemPostgresModel } from "@/features/plaid/data/plaid-item-model";
import { plaidItems } from "@/features/plaid/data/plaid-item-model/schema";
import { PlaidSyncLogPostgresModel } from "@/features/plaid/data/plaid-sync-log-model";
import { plaidSyncLogs } from "@/features/plaid/data/plaid-sync-log-model/schema";
import { PlaidTransactionPostgresModel } from "@/features/plaid/data/plaid-transaction-model";
import { plaidTransactions } from "@/features/plaid/data/plaid-transaction-model/schema";
import { plaidWebhookEvents } from "@/features/plaid/data/plaid-webhook-event-model/schema";
import type {
  PlaidAccountInfo,
  PlaidTransactionsSyncResult,
} from "@/features/plaid/types";
import type { AppLayers } from "@/foundation/composition";
import { createPlaidWebhookProcessorJob } from "@/scheduler/jobs/plaid-webhook-processor-job";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { Identity } from "@/server/api/identity";
import { formatError } from "@/server/graphql/format-error";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { InternalServerError, ServiceUnavailableError } from "@/shared/errors";
import { PlaidSyncService } from "../plaid-sync-service";

/**
 * Plaid sends each change once for each cursor, so the cursor must not move past a
 * transaction that was left out because we did not know its account
 * (w31-routine/778). Against PostgreSQL; the service, the job and the adapters are
 * the real ones. Plaid, the ledger and the authorization decision are not.
 */

jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (token: string) => token,
}));

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const LEDGER_REPO_ID = 42;
const LEDGER = {
  data: { success: true, data: { id: LEDGER_REPO_ID, full_name: "o/l" } },
};
const BANK = "bank";
const me: Identity = {
  userId: "user_fixture",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_fixture",
};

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

type Transaction = PlaidTransactionsSyncResult["added"][number];
/** What Plaid sends as one page. */
type Change = {
  added?: Transaction[];
  modified?: Transaction[];
  removed?: string[];
};

const CHECKING: PlaidAccountInfo = {
  accountId: "checking",
  name: "Everyday",
  type: "depository",
  subtype: "checking",
  mask: "1234",
  currency: "USD",
};
const SAVINGS: PlaidAccountInfo = {
  ...CHECKING,
  accountId: "savings",
  name: "Rainy Day",
  subtype: "savings",
  mask: "5678",
};
/** The first account, as Plaid names it under another id (w31-routine/777). */
const RENEWED = { ...CHECKING, accountId: "renewed" };

const charge = (
  transactionId: string,
  over: Partial<Transaction> = {},
): Transaction => ({
  transactionId,
  accountId: "checking",
  amount: 12.5,
  date: "2026-12-30",
  name: "Example Grocer",
  merchantName: null,
  category: null,
  isPending: false,
  pendingTransactionId: null,
  ...over,
});
const saving = (transactionId: string) =>
  charge(transactionId, { accountId: "savings" });

const plaidRefusal = (errorCode: string) =>
  Object.assign(new Error("Request failed with status code 400"), {
    isAxiosError: true,
    response: {
      status: 400,
      data: { error_code: errorCode, error_message: "fixture" },
    },
  });
const isDown = () => {
  throw plaidRefusal("INTERNAL_SERVER_ERROR");
};

/** A bank at Plaid, and this server. */
function connect() {
  const plaid = {
    /** What Plaid answers when it is asked for the accounts. */
    accounts: (): PlaidAccountInfo[] => [CHECKING],
    accountRequests: 0,
    /** All that Plaid has to send; a cursor is how much of it was sent. */
    changes: [] as Change[],
  };
  const plaidClient = {
    getItem: async () => ({ institutionId: "ins_fixture", error: null }),
    getAccounts: async () => {
      plaid.accountRequests += 1;
      return plaid.accounts();
    },
    transactionsSync: async (_token: string, cursor?: string) => {
      const sent = Number(cursor ?? 0);
      const {
        added = [],
        modified = [],
        removed = [],
      } = plaid.changes[sent] ?? {};
      const next = Math.min(sent + 1, plaid.changes.length);
      return {
        added,
        modified,
        removed: removed.map((transactionId) => ({ transactionId })),
        nextCursor: String(next),
        hasMore: next < plaid.changes.length,
      };
    },
  };
  const favaClientFactory = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => LEDGER },
      admin: { getLedgerByRepoId: async () => LEDGER },
    }),
  };
  const models = {
    plaidItem: new PlaidItemPostgresModel(),
    plaidAccount: new PlaidAccountPostgresModel(),
    plaidTransaction: new PlaidTransactionPostgresModel(),
    plaidSyncLog: new PlaidSyncLogPostgresModel(),
  };
  const authorization = { authorizeOrThrow: async () => ({ allowed: true }) };
  const plaidSync = new PlaidSyncService(
    plaidClient as never,
    favaClientFactory as never,
    models as never,
    db,
    authorization as never,
  );
  const layers = {
    database: { db, models },
    clients: { plaidClient, favaClientFactory },
    services: { authorization, plaidSync },
  } as unknown as AppLayers;
  return {
    plaid,
    layers,
    sync: (dryRun = false) =>
      plaidSync.syncItemTransactions(me, BANK, "manual", "o/l", dryRun),
    processWebhooks: () =>
      createPlaidWebhookProcessorJob(layers, {} as AppConfig).task(),
  };
}

const addBank = (id: string) =>
  db.insert(plaidItems).values({
    id,
    userId: me.userId,
    ledgerRepoId: LEDGER_REPO_ID,
    itemId: `item-${id}`,
    accessToken: id,
    institutionId: `ins-${id}`,
    institutionName: "Example Bank",
  });

const bank = async () => {
  const [row] = await db
    .select({
      cursor: plaidItems.transactionsCursor,
      status: plaidItems.status,
    })
    .from(plaidItems)
    .where(eq(plaidItems.id, BANK));
  return row;
};
const lastLog = async () => {
  const [row] = await db
    .select()
    .from(plaidSyncLogs)
    .orderBy(desc(plaidSyncLogs.createdAt))
    .limit(1);
  return row;
};
const accountIds = async () =>
  (
    await db
      .select({ accountId: plaidAccounts.accountId })
      .from(plaidAccounts)
      .where(eq(plaidAccounts.plaidItemId, BANK))
      .orderBy(asc(plaidAccounts.accountId))
  ).map(({ accountId }) => accountId);
/** What waits for review. */
const waiting = async () =>
  (
    await db
      .select({ id: plaidTransactions.transactionId })
      .from(plaidTransactions)
      .where(eq(plaidTransactions.syncedToLedger, false))
      .orderBy(asc(plaidTransactions.transactionId))
  ).map(({ id }) => id);

let server: ReturnType<typeof connect>;
beforeEach(async () => {
  await db.execute(sql`truncate ${plaidItems} cascade`);
  await db.execute(sql`truncate ${plaidWebhookEvents}`);
  await addBank(BANK);
  server = connect();
  // Synced once, with one account.
  server.plaid.changes = [{ added: [charge("first")] }];
  await server.sync();
  server.plaid.accountRequests = 0;
});

describe("a transaction of an account that the user has just shared", () => {
  /** The user has shared the savings account, and Plaid sends its transactions. */
  const share = () =>
    server.plaid.changes.push(
      { added: [charge("t1")] },
      { added: [saving("s1")] },
      { added: [charge("t2")] },
    );

  it("waits with the cursor while Plaid does not name the account, and the others do not", async () => {
    share();
    server.plaid.accounts = isDown;

    await expect(server.sync()).rejects.toMatchObject({
      constructor: ServiceUnavailableError,
      metadata: { hint: expect.stringContaining("Nothing is lost") },
    });

    expect(await bank()).toEqual({ cursor: "1", status: "active" });
    expect(await waiting()).toEqual(["first", "t1", "t2"]);
    expect(await lastLog()).toMatchObject({
      status: "failed",
      transactionsFetched: 3,
      transactionsAdded: 2,
    });

    server.plaid.accounts = () => [CHECKING, SAVINGS];
    expect(await server.sync()).toMatchObject({ transactionsAdded: 1 });
    expect(await bank()).toEqual({ cursor: "4", status: "active" });
    expect(await waiting()).toEqual(["first", "s1", "t1", "t2"]);
  });

  it.each([
    ["the first request for the accounts failed", isDown],
    ["it was shared after that request", () => [CHECKING]],
  ])("comes in at once when %s", async (_when, first) => {
    share();
    server.plaid.accounts = () =>
      server.plaid.accountRequests === 1 ? first() : [CHECKING, SAVINGS];

    expect(await server.sync(true)).toMatchObject({ wouldAdd: 1 });
    server.plaid.accountRequests = 0;
    expect(await server.sync()).toMatchObject({ transactionsAdded: 3 });

    expect(await waiting()).toEqual(["first", "s1", "t1", "t2"]);
    expect(await bank()).toMatchObject({ cursor: "4" });
  });

  it("is refused alike on REST, GraphQL and MCP, in a preview too, which writes nothing", async () => {
    server.plaid.changes.push({ added: [charge("t1"), saving("s1")] });
    server.plaid.accounts = isDown;
    const { layers } = server;
    const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
    const resolver = new PlaidMutationResolver(
      {} as never,
      layers.services.plaidSync,
    );
    const schema = await buildSchema({
      // A schema needs a query as well.
      resolvers: [PlaidMutationResolver, HealthResolver],
      container: {
        get: (target) =>
          target === PlaidMutationResolver ? resolver : new HealthResolver(),
      },
      validate: true,
    });
    const rest = await startV1TestServer(layers, config);
    rest.setIdentity(me);
    const registry = assembleMcpRegistry(
      {
        identity: me,
        services: layers.services,
      } as unknown as McpRequestContext,
      config,
    );
    const client = new Client({ name: "unknown-account", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), registry.connect(b)]);

    const refusals = async (dryRun: boolean) => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/o/l/banks/${BANK}/sync?dry_run=${dryRun}`,
        { method: "POST" },
      );
      const { error } = (await response.json()) as {
        error: { code: string; message: string; metadata: { hint: string } };
      };
      const { errors = [] } = await graphql({
        schema,
        source: `mutation { syncPlaidTransactions(itemId: "${BANK}", ledgerId: "o/l", dryRun: ${dryRun}) { success } }`,
        contextValue: { identity: me, getCurrentIdentity: () => me },
      });
      const formatted = formatError(errors[0].toJSON(), errors[0]);
      const tool = await client.callTool({
        name: "syncBankTransactions",
        arguments: { ledger: "o/l", itemId: BANK, dry_run: dryRun },
      });
      const envelope = tool.structuredContent as {
        error: { code: string; message: string; hint: string };
      };
      return [
        [response.status, error.code, error.message, error.metadata.hint],
        [
          503,
          formatted.extensions?.code,
          formatted.message,
          formatted.extensions?.hint,
        ],
        [503, envelope.error.code, envelope.error.message, envelope.error.hint],
      ];
    };
    try {
      const everywhere = Array(3).fill([
        503,
        "SERVICE_UNAVAILABLE",
        "The bank's list of accounts is temporarily unavailable",
        expect.stringContaining("Sync again in a few minutes"),
      ]);
      const before = await lastLog();
      expect(await refusals(true)).toEqual(everywhere);
      expect(await waiting()).toEqual(["first"]);
      expect(await lastLog()).toEqual(before);

      expect(await refusals(false)).toEqual(everywhere);
      expect(await waiting()).toEqual(["first", "t1"]);
    } finally {
      await client.close();
      await registry.close();
      await rest.close();
    }
  });

  it("waits also when the bank names no account at all", async () => {
    await db.execute(sql`truncate ${plaidAccounts} cascade`);
    server.plaid.changes.push({ added: [charge("t1")] });
    server.plaid.accounts = () => [];

    await expect(server.sync()).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(await bank()).toMatchObject({ cursor: "1" });

    server.plaid.accounts = () => [CHECKING];
    await server.sync();
    expect(await waiting()).toEqual(["t1"]);
  });

  it("waits for the user's sign-in when Plaid asks for one", async () => {
    share();
    server.plaid.accounts = () => {
      throw plaidRefusal("ITEM_LOGIN_REQUIRED");
    };

    await expect(server.sync()).rejects.toMatchObject({
      metadata: { reasonCode: "BANK_LOGIN_REQUIRED" },
    });
    expect(await bank()).toEqual({ cursor: "1", status: "requires_reauth" });
    expect(await waiting()).toEqual(["first", "t1", "t2"]);

    await db.update(plaidItems).set({ status: "active", errorCode: null });
    server.plaid.accounts = () => [CHECKING, SAVINGS];
    await server.sync();
    expect(await waiting()).toEqual(["first", "s1", "t1", "t2"]);
  });

  it("is asked for again a few times only, and holds up no other account while it lasts", async () => {
    share();
    server.plaid.accounts = isDown;
    const notify = (id: string) =>
      db.insert(plaidWebhookEvents).values({
        id,
        webhookType: "TRANSACTIONS",
        webhookCode: "SYNC_UPDATES_AVAILABLE",
        itemId: `item-${BANK}`,
        rawBody: "{}",
      });
    const event = async (id: string) => {
      const [row] = await db
        .select()
        .from(plaidWebhookEvents)
        .where(eq(plaidWebhookEvents.id, id));
      return row;
    };
    const passBackoff = () =>
      db
        .update(plaidWebhookEvents)
        .set({ nextRetryAt: sql`now() - interval '1 day'` })
        .where(sql`${plaidWebhookEvents.nextRetryAt} is not null`);

    await notify("e1");
    for (let run = 1; run <= 7; run += 1) {
      await server.processWebhooks();
      await passBackoff();
    }
    expect(await event("e1")).toMatchObject({
      status: "failed",
      attempts: 5,
      nextRetryAt: null,
      errorMessage: expect.stringContaining("INTERNAL_SERVER_ERROR"),
    });
    // Two for each attempt.
    expect(server.plaid.accountRequests).toBe(10);

    // What comes later for the account that is known comes in.
    server.plaid.changes.push({ added: [charge("t3")] });
    await notify("e2");
    await server.processWebhooks();
    expect(await waiting()).toEqual(["first", "t1", "t2", "t3"]);

    // And the rest once Plaid answers, with the next attempt.
    server.plaid.accounts = () => [CHECKING, SAVINGS];
    await passBackoff();
    await server.processWebhooks();
    expect(await event("e2")).toMatchObject({ status: "completed" });
    expect(await waiting()).toEqual(["first", "s1", "t1", "t2", "t3"]);
  });
});

describe("the cursor moves", () => {
  it("when every transaction belongs to a known account, though the accounts cannot be read", async () => {
    server.plaid.changes.push({
      added: [charge("t1")],
      modified: [charge("first", { amount: 13 })],
    });
    server.plaid.accounts = isDown;

    expect(await server.sync()).toMatchObject({
      transactionsAdded: 1,
      transactionsModified: 1,
    });

    expect(await bank()).toMatchObject({ cursor: "2" });
    expect(server.plaid.accountRequests).toBe(1);
  });

  it("past an account that the user left out, which stays out", async () => {
    server.plaid.changes.push({
      added: [charge("t1"), saving("s1")],
      modified: [saving("s0")],
    });

    expect(await server.sync()).toMatchObject({ transactionsAdded: 1 });

    expect(await bank()).toMatchObject({ cursor: "2" });
    expect(await accountIds()).toEqual(["checking"]);
    expect(await waiting()).toEqual(["first", "t1"]);
  });

  it("past an account that is switched off, without asking for it", async () => {
    server.plaid.accounts = () => [CHECKING, SAVINGS];
    await server.sync();
    await db
      .update(plaidAccounts)
      .set({ enabled: false })
      .where(eq(plaidAccounts.accountId, "savings"));
    server.plaid.changes.push({ added: [charge("t1"), saving("s1")] });
    server.plaid.accountRequests = 0;
    server.plaid.accounts = isDown;

    expect(await server.sync()).toMatchObject({ transactionsAdded: 1 });

    expect(await bank()).toMatchObject({ cursor: "2" });
    expect(server.plaid.accountRequests).toBe(1);
    expect(await waiting()).toEqual(["first", "t1"]);
  });

  it("past an account that is stored for another bank, which no repeat changes", async () => {
    await addBank("elsewhere");
    await new PlaidAccountPostgresModel().create(db, {
      plaidItemId: "elsewhere",
      accountId: "savings",
      accountName: "Rainy Day",
      accountType: "depository",
    });
    server.plaid.changes.push({ added: [charge("t1"), saving("s1")] });
    server.plaid.accounts = () => [CHECKING, SAVINGS];

    expect(await server.sync()).toMatchObject({ transactionsAdded: 1 });
    expect(await bank()).toMatchObject({ cursor: "2" });
  });
});

describe("an account that Plaid gives a new id while it does not name the accounts", () => {
  it("takes the change of a transaction that comes under the new id later", async () => {
    server.plaid.changes.push({
      modified: [charge("first", { accountId: "renewed", amount: 13 })],
    });
    server.plaid.accounts = isDown;
    await expect(server.sync()).rejects.toBeInstanceOf(ServiceUnavailableError);

    server.plaid.accounts = () => [RENEWED];
    expect(await server.sync()).toMatchObject({ transactionsModified: 1 });
    expect(await accountIds()).toEqual(["renewed"]);
  });

  it("does not stage again what is in the ledger", async () => {
    await db.update(plaidTransactions).set({ syncedToLedger: true });
    server.plaid.changes.push(
      { removed: ["first"] },
      { added: [charge("again", { accountId: "renewed" })] },
    );
    server.plaid.accounts = isDown;
    await expect(server.sync()).rejects.toBeInstanceOf(ServiceUnavailableError);

    server.plaid.accounts = () => [RENEWED];
    await server.sync();

    expect(await bank()).toMatchObject({ cursor: "3" });
    expect(await waiting()).toEqual([]);
  });
});

it("keeps out no other transaction for one that cannot be stored, and does not move the cursor past it", async () => {
  const tooLarge = charge("t1", { amount: 1e10 });
  server.plaid.changes.push({ added: [tooLarge, charge("t2")] });

  await expect(server.sync()).rejects.toBeInstanceOf(InternalServerError);
  expect(await bank()).toMatchObject({ cursor: "1" });
  expect(await waiting()).toEqual(["first", "t2"]);

  tooLarge.amount = 1;
  await server.sync();
  expect(await bank()).toMatchObject({ cursor: "2" });
  expect(await waiting()).toEqual(["first", "t1", "t2"]);
});
