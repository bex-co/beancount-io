import "reflect-metadata";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createCache } from "cache-manager";
import { eq, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { graphql } from "graphql";
import { Pool } from "pg";
import { buildSchema } from "type-graphql";
import { config as shippedConfig } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import { users } from "@/features/auth/data/user-model/schema";
import { LedgerMutationResolver } from "@/features/ledger/api/resolvers/ledger-resolver.mutation";
import { plaidAccounts } from "@/features/plaid/data/plaid-account-model/schema";
import { plaidItems } from "@/features/plaid/data/plaid-item-model/schema";
import { plaidTransactions } from "@/features/plaid/data/plaid-transaction-model/schema";
import { plaidWebhookEvents } from "@/features/plaid/data/plaid-webhook-event-model/schema";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { PlaidQueryResolver } from "@/features/plaid/api/resolvers/plaid-resolver.query";
import { GiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import {
  buildServiceLayer,
  buildWorkflowLayer,
  type AppLayers,
  type ClientFactoryLayer,
} from "@/foundation/composition";
import { FavaApiError } from "@/foundation/fava";
import { PostgresRedisImpl } from "@/foundation/models/postgres-redis-impl";
import { createPlaidWebhookProcessorJob } from "@/scheduler/jobs/plaid-webhook-processor-job";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { Identity } from "@/server/api/identity";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { createCacheHelper } from "@/shared/cache";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/775. At some banks the end of one connection takes the others of the
 * same user with it. The three surfaces, the services, the authorization decision,
 * the job that works on Plaid's notifications and PostgreSQL are the shipped ones.
 * Plaid, the ledger service and Gitea are stand-ins, and nothing calls them.
 */
jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (token: string) => token,
  encryptToken: (token: string) => token,
}));

/** What each user may do with each repository; nothing when they cannot see it. */
const mockAccess: Record<string, Record<string, "admin" | "read">> = {};
const mockRepos = new Map<number, string>();
jest.mock("@/features/gitea/service/gitea-client-factory", () => ({
  createGiteaClient: (username: string) => ({
    repos: {
      repoGet: async (owner: string, name: string) => {
        const id = [...mockRepos].find(
          ([, n]) => n === `${owner}/${name}`,
        )?.[0];
        const role = mockAccess[username]?.[`${owner}/${name}`];
        if (!id || !role) throw { status: 404 };
        const admin = role === "admin";
        return {
          data: { id, permissions: { admin, push: admin, pull: true } },
        };
      },
    },
  }),
}));

const config = {
  ...shippedConfig,
  tempAssetS3: { ...shippedConfig.tempAssetS3, region: "us-east-1" },
  api: { ...shippedConfig.api, scopeEnforcement: "enforce" as const },
};
const callerOf = (name: string): Identity => ({
  userId: `usr_${name}`,
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: `tok_${name}`,
});
const alice = callerOf("alice");
const BOOKS = "alice/books";

/** Every connection: whose, in which repository, and to which bank. */
const CITI = { institutionId: "ins_5", institutionName: "Citi" };
const CHASE = { institutionId: "ins_56", institutionName: "Chase" };
const BANKS = {
  books: { user: "alice", repo: 1, ...CITI },
  side: { user: "alice", repo: 2, ...CITI },
  // Alice reads this ledger, and may do no more there.
  shared: { user: "alice", repo: 3, ...CITI },
  // Alice has lost the access to this one since.
  hidden: { user: "alice", repo: 4, ...CITI },
  // The ledger is gone.
  orphan: { user: "alice", repo: 9, ...CITI },
  chase: { user: "alice", repo: 2, ...CHASE },
  "bob-books": { user: "bob", repo: 1, ...CITI },
  "bob-own": { user: "bob", repo: 5, ...CITI },
};
type BankId = keyof typeof BANKS;

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: NodePgDatabase;
const RESOLVERS = [
  PlaidQueryResolver,
  PlaidMutationResolver,
  LedgerMutationResolver,
] as const;
/** Those of the server that runs now. */
const resolvers = new Map<unknown, unknown>();
let schema: Awaited<ReturnType<typeof buildSchema>>;

beforeAll(async () => {
  schema = await buildSchema({
    resolvers: RESOLVERS,
    container: { get: (ctor) => resolvers.get(ctor) as never },
    validate: true,
  });
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, {
    migrationsFolder: join(process.cwd(), "src/drizzle/migrations"),
  });
  await db.insert(users).values(
    ["alice", "bob", "carol"].map((name) => ({
      id: `usr_${name}`,
      email: `${name}@example.com`,
      ledger_username: name,
      ledger_password: "fixture",
    })),
  );
}, 120_000);

afterAll(async () => {
  await closePool(pool);
  await container?.stop();
}, 60_000);

/** Each bank has one mapped account, two staged transactions, and a booked one. */
async function connect(ids: BankId[]) {
  for (const id of ids) {
    const { user, repo, ...institution } = BANKS[id];
    await db.insert(plaidItems).values({
      id,
      userId: `usr_${user}`,
      ledgerRepoId: repo,
      itemId: `item-${id}`,
      accessToken: `token-${id}`,
      ...institution,
    });
    await db.insert(plaidAccounts).values({
      id: `account-${id}`,
      plaidItemId: id,
      accountId: `plaid-account-${id}`,
      accountName: "Checking",
      accountType: "depository",
      ledgerAccount: "Assets:Bank",
    });
    await db.insert(plaidTransactions).values(
      [false, false, true].map((syncedToLedger, n) => ({
        id: `${id}-${n}`,
        plaidAccountId: `account-${id}`,
        transactionId: `${id}-${n}`,
        date: "2026-12-31",
        amount: "1.00",
        name: "Coffee",
        syncedToLedger,
      })),
    );
  }
}

async function buildServer(caller: Identity = alice) {
  /** Whether the ledger service fails to name the other ledgers. */
  const host = { namesFail: false };
  const ok = (data?: unknown) => ({ data: { success: true, data } });
  const view = (id?: number) => {
    const full_name = mockRepos.get(id ?? 0);
    if (!full_name) throw new FavaApiError("missing", 404);
    const [owner, name] = full_name.split("/");
    const at = "2026-06-01T09:00:00Z";
    return ok({
      id,
      name,
      full_name,
      owner: { login: owner },
      private: true,
      empty: false,
      size: 10,
      description: "",
      created_at: at,
      updated_at: at,
    });
  };
  const idOf = (fullName: string) =>
    [...mockRepos].find(([, name]) => name === fullName)?.[0];
  const api = {
    ledgers: {
      getLedger: async (owner: string, name: string) =>
        view(idOf(`${owner}/${name}`)),
      deleteLedger: async (owner: string, name: string) => {
        mockRepos.delete(idOf(`${owner}/${name}`)!);
        return ok();
      },
    },
    collaborators: {
      getLedgerCollaboratorPermission: async (
        owner: string,
        name: string,
        username: string,
      ) =>
        ok({
          permission: mockAccess[username]?.[`${owner}/${name}`] ?? "none",
        }),
    },
    admin: {
      getLedgerByRepoId: async (id: number) => {
        if (host.namesFail && id !== 1) throw new FavaApiError("down", 503);
        return view(id);
      },
    },
  };
  const ended: string[] = [];
  const cache = createCache();
  const models = new PostgresRedisImpl(db, cache, config);
  const database = { db, models } as never;
  const clients = {
    favaClientFactory: {
      getAdminClient: () => api,
      getPublicApiClient: async () => api,
      getApiContext: async () => ({ favaApiClient: api }),
    },
    giteaClientFactory: new GiteaClientFactory(models, db, config),
    plaidClient: {
      removeItem: async (token: string) => void ended.push(token),
      // What the user has chosen in Plaid's window at the end of a Reconnect.
      getAccounts: async (token: string) => [
        {
          accountId: token.replace("token", "plaid-account"),
          name: "Checking",
          type: "depository",
          subtype: null,
          mask: null,
          currency: "USD",
        },
      ],
    },
    sendgrid: {},
    cacheHelper: createCacheHelper(cache),
  } as unknown as ClientFactoryLayer;
  const services = buildServiceLayer({ database, clients, config });
  const workflows = buildWorkflowLayer({ database, clients, services, config });
  const layers = { database, clients, services, workflows } as never;

  resolvers
    .set(PlaidQueryResolver, new PlaidQueryResolver(services.plaidItem))
    .set(
      PlaidMutationResolver,
      new PlaidMutationResolver(services.plaidItem, services.plaidSync),
    )
    .set(LedgerMutationResolver, new LedgerMutationResolver(workflows.ledger));
  const rest = await startV1TestServer(layers as AppLayers, config);
  rest.setIdentity(caller);
  const mcpServer = assembleMcpRegistry(
    {
      identity: caller,
      services,
      ledgerWorkflow: workflows.ledger,
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "same-bank", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), mcpServer.connect(b)]);

  const gql = async (source: string) => {
    const { data, errors } = await graphql({
      schema,
      source,
      contextValue: { identity: caller, getCurrentIdentity: () => caller },
    });
    expect(errors).toBeUndefined();
    return JSON.parse(JSON.stringify(data)) as Record<string, never>;
  };
  const request = async (method: string, path: string, body?: object) => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/${BOOKS}${path}`,
      {
        method,
        headers: { "content-type": "application/json" },
        body: body && JSON.stringify(body),
      },
    );
    const json = (await response.json()) as never;
    expect([response.status, json]).toEqual([200, json]);
    return json;
  };
  const tool = async (name: string, args: object) => {
    const result = await client.callTool({
      name,
      arguments: { ledger: BOOKS, dry_run: true, ...args },
    });
    expect(result.isError).not.toBe(true);
    return (result.structuredContent as { result: never }).result;
  };
  return {
    host,
    ended,
    services,
    workflows,
    /** Each way to learn what a disconnect of `books` would do. */
    impact: {
      "REST's preview": () => request("DELETE", "/banks/books?dry_run=true"),
      "MCP's preview": () => tool("unlinkBankConnection", { itemId: "books" }),
      "REST's read of the bank": () => request("GET", "/banks/books"),
      "MCP's read of the bank": async () => {
        const uri = `beancount://${BOOKS}/banks/books`;
        const [content] = (await client.readResource({ uri })).contents;
        return JSON.parse((content as { text: string }).text);
      },
      "GraphQL's read of the bank": async () =>
        (
          await gql(
            `{ r: getPlaidItem(id: "books") { institutionName waitingTransactions alsoConnectedTo } }`,
          )
        ).r,
    } satisfies Record<string, () => Promise<Impact>>,
    previewDelete: {
      rest: async () =>
        ((await request("DELETE", "", { dryRun: true })) as { preview: never })
          .preview,
      mcp: async () =>
        ((await tool("deleteLedger", {})) as { preview: never }).preview,
      gql: async () =>
        (
          (
            await gql(
              `mutation { r: deleteLedger(ledgerId: "${BOOKS}", dryRun: true) { preview { name banksElsewhere { institutionName alsoConnectedTo } warnings } } }`,
            )
          ).r as { preview: never }
        ).preview,
    } as Record<Surface, () => Promise<DeletePreview>>,
    notified: async (webhookCode: string, bank: BankId) => {
      await db.insert(plaidWebhookEvents).values({
        id: `event-${bank}`,
        webhookType: "ITEM",
        webhookCode,
        itemId: `item-${bank}`,
        rawBody: "{}",
      });
      await createPlaidWebhookProcessorJob(layers, config).task();
    },
    close: async () => {
      await client.close();
      await mcpServer.close();
      await rest.close();
    },
  };
}

type Surface = "rest" | "mcp" | "gql";
const SURFACES: Surface[] = ["rest", "mcp", "gql"];
interface Impact {
  waitingTransactions?: number | null;
  alsoConnectedTo?: string[] | null;
}
interface DeletePreview {
  banksElsewhere?: object[] | null;
  warnings: string[];
}

let server: Awaited<ReturnType<typeof buildServer>>;
const start = async (caller?: Identity) => {
  await server?.close();
  server = await buildServer(caller);
};

beforeEach(async () => {
  await db.execute(sql`truncate ${plaidItems}, ${plaidWebhookEvents} cascade`);
  mockRepos.clear();
  [
    [1, BOOKS],
    [2, "alice/side"],
    [3, "carol/shared"],
    [4, "carol/hidden"],
    [5, "bob/own"],
  ].forEach(([id, name]) => mockRepos.set(id as number, name as string));
  Object.assign(mockAccess, {
    alice: { [BOOKS]: "admin", "alice/side": "admin", "carol/shared": "read" },
    bob: { [BOOKS]: "admin", "bob/own": "admin" },
  });
  await start();
});
afterAll(() => server?.close());

const bankRow = async (id: BankId) =>
  (await db.select().from(plaidItems).where(eq(plaidItems.id, id)))[0];
const ALL = Object.keys(BANKS) as BankId[];

/** The banks that are left, each whole: with its mapping and every transaction. */
const whole = async () => {
  const accounts = await db.select().from(plaidAccounts);
  const rows = await db.select().from(plaidTransactions);
  return (await db.select().from(plaidItems))
    .filter(({ id }) =>
      accounts.some(
        (account) =>
          account.plaidItemId === id &&
          account.ledgerAccount === "Assets:Bank" &&
          rows.filter((row) => row.plaidAccountId === account.id).length === 3,
      ),
    )
    .map(({ id }) => id)
    .sort();
};
const without = (...gone: BankId[]) =>
  ALL.filter((id) => !gone.includes(id)).sort();

const PREVIEWS = ["REST's preview", "MCP's preview"] as const;
const READS = [
  "REST's read of the bank",
  "MCP's read of the bank",
  "GraphQL's read of the bank",
] as const;

describe.each([...PREVIEWS, ...READS])("%s", (way) => {
  const ask = (): Promise<Impact> => server.impact[way]();

  it("counts what waits, and names the caller's other ledgers with the bank", async () => {
    await connect(ALL);

    const impact = await ask();

    expect(impact).toMatchObject({
      institutionName: "Citi",
      waitingTransactions: 2,
      alsoConnectedTo: ["alice/side", "carol/shared"],
    });
    // Neither the ledger that the caller cannot see, nor anything of Bob's.
    expect(JSON.stringify(impact)).not.toMatch(/hidden|bob/);
    expect(server.ended).toEqual([]);
    expect(await whole()).toEqual(without());
    expect(await db.select().from(plaidWebhookEvents)).toEqual([]);
  });

  it("names no ledger when the same bank is nowhere else", async () => {
    await connect(["books", "chase", "bob-own"]);

    expect(await ask()).toMatchObject({ alsoConnectedTo: [] });
  });

  it("does not take two banks for the same one that Plaid could not name", async () => {
    await connect(["books", "side"]);
    await db
      .update(plaidItems)
      .set({ institutionId: "unknown", institutionName: "Unknown" });

    expect(await ask()).toMatchObject({ alsoConnectedTo: [] });
  });

  it("does not tell a credential for one ledger whether there is another", async () => {
    await start({ ...alice, ledgerScope: BOOKS });
    await connect(["books"]);
    const alone = await ask();
    await connect(["side"]);

    const impact = await ask();

    expect(impact).toEqual(alone);
    expect(impact.alsoConnectedTo ?? null).toBeNull();
  });

  it("says the rest when the ledger service cannot name the others", async () => {
    await connect(["books", "side"]);
    server.host.namesFail = true;

    const impact = await ask();

    expect(impact.alsoConnectedTo ?? null).toBeNull();
    expect(impact.waitingTransactions).toBe(2);
  });
});

describe.each(PREVIEWS)("%s, in words", (way) => {
  const warnings = async () =>
    ((await server.impact[way]()) as { warnings: string[] }).warnings;
  const GOES =
    "Disconnecting deletes the bank's account mappings and 2 transactions still waiting for review. Entries in the ledger stay.";

  it("says what goes, what stays, and where else the bank may stop", async () => {
    await connect(ALL);

    expect(await warnings()).toEqual([
      GOES,
      expect.stringMatching(/Citi to alice\/side, carol\/shared .*may stop/),
    ]);
  });

  it("speaks of no other ledger when there is none", async () => {
    await connect(["books"]);

    expect(await warnings()).toEqual([GOES]);
  });

  it("says so when that is not known", async () => {
    await connect(["books", "side"]);
    server.host.namesFail = true;

    expect(await warnings()).toEqual([
      GOES,
      expect.stringMatching(/not known whether/),
    ]);
  });
});

describe.each(SURFACES)(
  "the preview of a ledger's deletion (%s)",
  (surface) => {
    it("names the caller's own banks that other ledgers have, and nobody else's", async () => {
      await connect(ALL);

      const preview = await server.previewDelete[surface]();

      expect(preview.banksElsewhere).toEqual([
        {
          institutionName: "Citi",
          alsoConnectedTo: ["alice/side", "carol/shared"],
        },
      ]);
      expect(preview.warnings[2]).toMatch(/alice\/side, carol\/shared/);
      expect(JSON.stringify(preview)).not.toMatch(/hidden|bob/);
      expect(server.ended).toEqual([]);
      expect(await whole()).toEqual(without());
    });

    it("does not say that another member has a bank elsewhere", async () => {
      await connect(["bob-books", "bob-own"]);

      const preview = await server.previewDelete[surface]();

      expect(preview.banksElsewhere).toEqual([]);
      expect(preview.warnings).toHaveLength(2);
    });

    it("does not tell a credential for one ledger whether there is another", async () => {
      await start({ ...alice, ledgerScope: BOOKS });
      await connect(["books"]);
      const alone = await server.previewDelete[surface]();
      await connect(["side"]);

      const preview = await server.previewDelete[surface]();

      expect(preview).toEqual(alone);
      expect(preview.banksElsewhere ?? null).toBeNull();
    });
  },
);

const REVOKED = "USER_PERMISSION_REVOKED";
const unlink = () =>
  server.services.plaidItem.unlinkItem(alice, "books", BOOKS);

describe("a bank that the user has on other ledgers", () => {
  beforeEach(() => connect(ALL));

  it("is ended when they disconnect it, and the others stay as they are", async () => {
    await expect(unlink()).resolves.toEqual({ dryRun: false, unlinked: true });

    expect(server.ended).toEqual(["token-books"]);
    expect(await whole()).toEqual(without("books"));
    expect(await bankRow("side")).toMatchObject({
      status: "active",
      errorCode: null,
    });
  });

  it.each([
    ["the bank was disconnected on another ledger", "side" as const, unlink],
    [
      "another ledger with it was deleted",
      "side" as const,
      () =>
        server.workflows.ledger.deleteLedger({
          identity: alice,
          ledgerId: BOOKS,
        }),
    ],
    [
      "somebody else deleted a ledger with it",
      "bob-own" as const,
      () =>
        server.workflows.ledger.deleteLedger({
          identity: alice,
          ledgerId: BOOKS,
        }),
    ],
  ])(
    "keeps everything and asks for the sign-in when Plaid reports it as revoked after %s",
    async (_when, bank, end) => {
      await end();
      const before = await whole();

      await server.notified(REVOKED, bank);

      expect(await whole()).toEqual(before);
      expect(before).toContain(bank);
      expect(await bankRow(bank)).toMatchObject({
        status: "requires_reauth",
        errorCode: REVOKED,
        errorMessage: expect.stringContaining("nothing here was deleted"),
      });
    },
  );

  it("is deleted when its user takes the access away, as before", async () => {
    await server.notified(REVOKED, "side");

    expect(await whole()).toEqual(without("side"));
  });

  it("is deleted also after another bank was disconnected", async () => {
    await unlink();

    await server.notified(REVOKED, "chase");

    expect(await whole()).toEqual(without("books", "chase"));
  });

  it("is deleted when its user has signed in again since", async () => {
    await unlink();
    await server.services.plaidItem.reconcileItemAccounts(
      alice,
      "side",
      "alice/side",
    );

    await server.notified(REVOKED, "side");

    expect(await whole()).toEqual(without("books", "side"));
  });

  it("is deleted when that disconnect was more than three days ago", async () => {
    await unlink();
    await db
      .update(plaidWebhookEvents)
      .set({ createdAt: new Date(Date.now() - 73 * 60 * 60 * 1000) });

    await server.notified(REVOKED, "side");

    expect(await whole()).toEqual(without("books", "side"));
  });
});
