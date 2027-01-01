import "reflect-metadata";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { asc, eq, sql } from "drizzle-orm";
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
import { PlaidTransactionPostgresModel } from "@/features/plaid/data/plaid-transaction-model";
import { plaidTransactions } from "@/features/plaid/data/plaid-transaction-model/schema";
import type {
  PlaidAccountInfo,
  PlaidTransactionsSyncResult,
} from "@/features/plaid/types";
import { reconcileAccounts } from "@/features/plaid/utils/reconcile-accounts";
import type { AppLayers } from "@/foundation/composition";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { Identity } from "@/server/api/identity";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { ServiceUnavailableError } from "@/shared/errors";
import { PlaidSyncService } from "../plaid-sync-service";

/**
 * What a user has discarded stays away when Plaid sends it again
 * (w31-routine/780). Against PostgreSQL; the service, the models and the adapters
 * are the real ones. Plaid, the ledger and the authorization decision are not.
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
let schema: Awaited<ReturnType<typeof buildSchema>>;

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
  schema = await buildSchema({
    // A schema needs a query as well.
    resolvers: [PlaidMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === PlaidMutationResolver
          ? new PlaidMutationResolver({} as never, server.plaidSync)
          : new HealthResolver(),
    },
    validate: true,
  });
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
/** The same account, as Plaid names it under another id (w31-routine/777). */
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
  merchantName: "Example",
  category: ["Food"],
  isPending: false,
  pendingTransactionId: null,
  ...over,
});
/** The same charge, as Plaid sends it under the account's new id. */
const again = (transactionId: string, over: Partial<Transaction> = {}) =>
  charge(transactionId, { accountId: "renewed", ...over });

/** A bank at Plaid, and this server. */
function connect() {
  const plaid = {
    /** What Plaid answers when it is asked for the accounts. */
    accounts: (): PlaidAccountInfo[] => [CHECKING],
    /** All that Plaid has to send; a cursor is how much of it was sent. */
    changes: [] as Change[],
  };
  const plaidClient = {
    getItem: async () => ({ institutionId: "ins_fixture", error: null }),
    getAccounts: async () => plaid.accounts(),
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
  /** The `import-id` of each entry in the ledger. */
  const booked: string[] = [];
  const publicClient = {
    reports: {
      getLedgerBcioOptions: async () => ({ data: { success: true, data: {} } }),
    },
    ledgers: {
      getLedgerFile: async () => ({ data: { success: true, data: {} } }),
    },
    shell: {
      // Which ids it has, or what it holds on the bank's account: all the same charge.
      queryShellPost: async (
        _o: string,
        _r: string,
        body: { query: string },
      ) => {
        const rows = body.query.includes("SELECT id, date")
          ? booked.map((id) => [
              id,
              "2026-12-30",
              "Example",
              "Example Grocer",
              "Assets:Everyday",
              "-12.50",
              "USD",
              id,
              null,
            ])
          : booked
              .filter((id) => body.query.includes(`'${id}'`))
              .map((id) => [id]);
        return { data: { success: true, data: { result: { rows } } } };
      },
    },
    entries: {
      addBulkEntries: async (
        _owner: string,
        _repo: string,
        body: { entries: { item: { meta: Record<string, string> } }[] },
      ) => {
        booked.push(...body.entries.map(({ item }) => item.meta["import-id"]));
        return { data: { success: true, data: { entry_hashes: [] } } };
      },
    },
  };
  const favaClientFactory = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => LEDGER },
      admin: { getLedgerByRepoId: async () => LEDGER },
    }),
    getPublicApiClient: async () => publicClient,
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
    plaidSync,
    layers,
    booked,
    sync: (dryRun = false) =>
      plaidSync.syncItemTransactions(me, BANK, "manual", "o/l", dryRun),
    discard: (...transactionIds: string[]) =>
      plaidSync.deleteTransactions(me, "o/l", transactionIds),
    submit: (...transactionIds: string[]) =>
      plaidSync.submitTransactionsToLedger(
        me,
        "o",
        "l",
        transactionIds.map((transactionId) => ({
          transactionId,
          targetAccount: "Expenses:Food",
        })),
      ),
    /** What follows the user's choice in Plaid's window. */
    reconnect: () =>
      reconcileAccounts(
        { plaidClient, models, db },
        { itemId: BANK, accessToken: BANK, allowDeletes: true },
      ),
  };
}

/** Plaid starts again at the beginning, or the user has it sent again. */
const resetCursor = () =>
  db.update(plaidItems).set({ transactionsCursor: null });
const cursor = async () =>
  (await db.select().from(plaidItems).where(eq(plaidItems.id, BANK)))[0]
    .transactionsCursor;
/** What waits for review. */
const waiting = async () =>
  (
    await db
      .select({ id: plaidTransactions.transactionId })
      .from(plaidTransactions)
      .where(eq(plaidTransactions.syncedToLedger, false))
      .orderBy(asc(plaidTransactions.transactionId))
  ).map(({ id }) => id);
/** All that the staging table holds, as the database has it. */
const stored = async () =>
  (
    await db.execute<{ row: Record<string, unknown> }>(
      sql`select to_jsonb(t) as row from ${plaidTransactions} t order by transaction_id`,
    )
  ).rows.map(({ row }) => row);

let server: ReturnType<typeof connect>;
beforeEach(async () => {
  await db.execute(sql`truncate ${plaidItems} cascade`);
  await db.insert(plaidItems).values({
    id: BANK,
    userId: me.userId,
    ledgerRepoId: LEDGER_REPO_ID,
    itemId: `item-${BANK}`,
    accessToken: BANK,
    institutionId: "ins_fixture",
    institutionName: "Example Bank",
  });
  server = connect();
  server.plaid.changes = [
    { added: [charge("t1"), charge("t2", { date: "2026-12-31" })] },
  ];
  await server.sync();
  await db.update(plaidAccounts).set({ ledgerAccount: "Assets:Everyday" });
});

/** Discard over each surface's own adapter. */
const SURFACES: [string, (transactionId: string) => Promise<unknown>][] = [
  [
    "REST",
    async (transactionId) => {
      const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
      const rest = await startV1TestServer(server.layers, config);
      rest.setIdentity(me);
      try {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/o/l/bank-transactions`,
          {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ transactionIds: [transactionId] }),
          },
        );
        return await response.json();
      } finally {
        await rest.close();
      }
    },
  ],
  [
    "GraphQL",
    async (transactionId) => {
      const { data } = await graphql({
        schema,
        source: `mutation { deletePlaidTransactions(ledgerId: "o/l", transactionIds: ["${transactionId}"]) { success deletedCount } }`,
        contextValue: { identity: me, getCurrentIdentity: () => me },
      });
      return data?.deletePlaidTransactions;
    },
  ],
  [
    "MCP",
    async (transactionId) => {
      const registry = assembleMcpRegistry(
        {
          identity: me,
          services: server.layers.services,
        } as unknown as McpRequestContext,
        { api: { scopeEnforcement: "enforce" } } as AppConfig,
      );
      const client = new Client({ name: "discarded", version: "1" });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([client.connect(a), registry.connect(b)]);
      try {
        const tool = await client.callTool({
          name: "discardStagedBankTransactions",
          arguments: { ledger: "o/l", transactionIds: [transactionId] },
        });
        return tool.structuredContent;
      } finally {
        await client.close();
        await registry.close();
      }
    },
  ],
];

describe("a discarded transaction that Plaid sends again", () => {
  it.each(SURFACES)(
    "stays away after the cursor was reset, when it was discarded over %s",
    async (_surface, discard) => {
      expect(JSON.stringify(await discard("t1"))).toContain('"deletedCount":1');
      expect(await waiting()).toEqual(["t2"]);

      await resetCursor();
      expect(await server.sync(true)).toMatchObject({ wouldAdd: 0 });
      expect(await server.sync()).toMatchObject({ transactionsAdded: 0 });

      expect(await waiting()).toEqual(["t2"]);
    },
  );

  it("stays away while a sync is repeated from an earlier cursor", async () => {
    server.plaid.changes.push({
      added: [charge("t3"), charge("s1", { accountId: "savings" })],
    });
    server.plaid.accounts = () => {
      throw new Error("no answer");
    };
    await expect(server.sync()).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(await waiting()).toEqual(["t1", "t2", "t3"]);
    await server.discard("t3");

    await expect(server.sync()).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(await waiting()).toEqual(["t1", "t2"]);
    server.plaid.accounts = () => [
      CHECKING,
      { ...CHECKING, accountId: "savings", mask: "5678" },
    ];
    await server.sync();

    expect(await cursor()).toBe("2");
    expect(await waiting()).toEqual(["s1", "t1", "t2"]);
  });

  it("stays away when Plaid changes it, which counts as no change", async () => {
    await server.discard("t1");
    server.plaid.changes.push({ modified: [charge("t1", { amount: 13 })] });

    expect(await server.sync(true)).toMatchObject({ wouldModify: 0 });
    expect(await server.sync()).toMatchObject({ transactionsModified: 0 });

    expect(await waiting()).toEqual(["t2"]);
    expect((await stored())[0]).toMatchObject({
      transaction_id: "t1",
      amount: 13,
      merchant_name: null,
      category: null,
    });
  });

  it("cannot be imported or discarded once more", async () => {
    await server.discard("t1");

    for (const name of [server.discard, server.submit])
      await expect(name("t1")).rejects.toThrow(
        'Some transactions not found in database: "t1"',
      );
    await server.submit("t2");
    expect(server.booked).toEqual(["plaid:t2"]);
  });
});

describe("what is kept of a discarded transaction", () => {
  it("is its id, the time, and what tells it under another id", async () => {
    server.plaid.changes.push({
      added: [charge("t3", { pendingTransactionId: "p3" })],
    });
    await server.sync();
    await server.discard("t3");

    const row = (await stored()).find((r) => r.transaction_id === "t3")!;
    expect(Object.keys(row).filter((column) => row[column] !== null)).toEqual([
      "id",
      "date",
      "name",
      "amount",
      "created_at",
      "is_pending",
      "updated_at",
      "discarded_at",
      "transaction_id",
      "plaid_account_id",
      "synced_to_ledger",
    ]);
  });

  it.each([
    [
      "the account, which the user has left out",
      async () => {
        const other = { ...CHECKING, accountId: "other", mask: "5678" };
        server.plaid.accounts = () => [other];
        // Nothing that the user has discarded is said to have been waiting.
        expect(await server.reconnect()).toMatchObject({
          removedAccounts: [{ accountId: "checking", waitingTransactions: 1 }],
        });
      },
    ],
    [
      "the ledger's banks",
      () =>
        new PlaidItemPostgresModel().deleteByLedgerRepoId(db, LEDGER_REPO_ID),
    ],
    [
      "the user's banks",
      () => new PlaidItemPostgresModel().deleteByUserId(db, me.userId),
    ],
  ])("goes with %s", async (_what, remove) => {
    await server.discard("t1");
    expect(await stored()).toHaveLength(2);
    await remove();
    expect(await stored()).toEqual([]);
  });
});

describe("a transaction that was not discarded", () => {
  it("is the posted version of a pending charge that was", async () => {
    server.plaid.changes.push({
      added: [charge("pending", { isPending: true })],
    });
    await server.sync();
    await server.discard("pending");
    server.plaid.changes.push({
      removed: ["pending"],
      added: [charge("posted", { pendingTransactionId: "pending" })],
    });

    expect(await server.sync(true)).toMatchObject({
      wouldAdd: 1,
      wouldRemove: 0,
    });
    expect(await server.sync()).toMatchObject({
      transactionsAdded: 1,
      transactionsRemoved: 0,
    });

    // The pending one is gone for good, so nothing is kept of it.
    expect(await stored()).toMatchObject([
      { transaction_id: "posted", pending_transaction_id: "pending" },
      { transaction_id: "t1" },
      { transaction_id: "t2" },
    ]);
    expect(await waiting()).toEqual(["posted", "t1", "t2"]);
    await server.submit("posted");
    expect(server.booked).toEqual(["plaid:posted"]);
  });

  it("is one that Plaid has removed, and sends again", async () => {
    server.plaid.changes.push({ removed: ["t1"] });
    await server.sync();
    expect(await waiting()).toEqual(["t2"]);

    server.plaid.changes.push({ added: [charge("t1")] });
    await server.sync();
    expect(await waiting()).toEqual(["t1", "t2"]);
  });
});

describe("a discarded transaction of an account that Plaid gives a new id", () => {
  beforeEach(async () => {
    await server.discard("t1");
    server.plaid.accounts = () => [RENEWED];
  });

  it("stays away under its own id", async () => {
    server.plaid.changes = [{ added: [again("t1"), again("t3")] }];
    await resetCursor();
    await server.sync();
    expect(await waiting()).toEqual(["t2", "t3"]);
  });

  it.each([
    ["the update that removes it", [{ removed: ["t1"], added: [again("n1")] }]],
    ["a later one", [{ removed: ["t1"] }, { added: [again("n1")] }]],
  ])("stays away under another id, in %s", async (_when, changes) => {
    for (const change of changes) {
      server.plaid.changes.push(change);
      expect(await server.sync(true)).toMatchObject({
        wouldAdd: 0,
        wouldRemove: 0,
      });
      expect(await server.sync()).toMatchObject({
        transactionsAdded: 0,
        transactionsRemoved: 0,
      });
    }

    expect(await waiting()).toEqual(["t2"]);
    // It is known under that id from now on, and by nothing else.
    expect((await stored())[0]).toMatchObject({
      transaction_id: "n1",
      merchant_name: null,
      category: null,
      may_repeat_transaction_id: null,
    });
    // One more like it is another purchase.
    server.plaid.changes.push({ added: [again("n1"), again("n2")] });
    await server.sync();
    expect(await waiting()).toEqual(["n2", "t2"]);
  });

  it("stays away when Plaid removes it before it names the new id", async () => {
    server.plaid.accounts = () => {
      throw new Error("no answer");
    };
    server.plaid.changes.push({ removed: ["t1"], added: [again("n1")] });
    await expect(server.sync()).rejects.toBeInstanceOf(ServiceUnavailableError);

    server.plaid.accounts = () => [RENEWED];
    await server.sync();
    expect(await waiting()).toEqual(["t2"]);
  });

  it.each<[string, Change]>([
    ["Plaid did not remove the discarded one", { added: [again("n1")] }],
    [
      "the bank words it differently now",
      { removed: ["t1"], added: [again("n1", { name: "GROCER 0412" })] },
    ],
    [
      "the amount is another",
      { removed: ["t1"], added: [again("n1", { amount: 48 })] },
    ],
    [
      "it is pending, and the discarded one was not",
      { removed: ["t1"], added: [again("n1", { isPending: true })] },
    ],
  ])("is staged in doubt: %s", async (_why, change) => {
    server.plaid.changes.push(change);
    await server.sync();
    expect(await waiting()).toEqual(["n1", "t2"]);
    // It was not booked, so there is nothing to ask about.
    await server.submit("n1");
  });

  it("is asked about in doubt when the ledger has an entry like it", async () => {
    // Why the user discarded it: it is there already.
    server.booked.push("plaid:t1");
    server.plaid.changes.push({ added: [again("n1")] });
    await server.sync();

    await expect(server.submit("n1")).rejects.toMatchObject({
      metadata: {
        possibleDuplicates: [{ transactionId: "n1", importId: "plaid:t1" }],
      },
    });
  });

  it("does not take the place of one that looks the same and waits", async () => {
    const twin = { date: "2026-12-31" };
    await server.discard("t2");
    server.plaid.accounts = () => [CHECKING];
    server.plaid.changes.push({ added: [charge("twin", twin)] });
    await server.sync();
    server.plaid.accounts = () => [RENEWED];

    // Plaid may send both again, or only one.
    server.plaid.changes.push({
      removed: ["t2", "twin"],
      added: [again("n1", twin)],
    });
    expect(await server.sync()).toMatchObject({ transactionsAdded: 1 });
    expect(await waiting()).toEqual(["n1"]);
    // Both others are gone, so its import has nothing to ask about.
    expect((await stored())[0]).toMatchObject({
      transaction_id: "n1",
      may_repeat_transaction_id: null,
    });

    server.plaid.changes.push({ added: [again("n2", twin)] });
    await server.sync();
    expect(await waiting()).toEqual(["n1"]);
  });

  it("does not take the place of one that looks the same and is booked", async () => {
    const twin = { date: "2026-12-31" };
    await server.discard("t2");
    server.plaid.accounts = () => [CHECKING];
    server.plaid.changes.push({ added: [charge("twin", twin)] });
    await server.sync();
    await server.submit("twin");
    server.plaid.accounts = () => [RENEWED];

    server.plaid.changes.push({
      removed: ["t2", "twin"],
      added: [again("n1", twin), again("n2", twin)],
    });
    await server.sync();

    expect(await waiting()).toEqual([]);
    await expect(server.submit("n1")).rejects.toThrow("already synced");
    await expect(server.submit("n2")).rejects.toThrow("not found");
  });
});
