import "reflect-metadata";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { createCache } from "cache-manager";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { PlaidEnvironments } from "plaid";
import { config as shippedConfig } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import { users } from "@/features/auth/data/user-model/schema";
import { plaidAccounts } from "@/features/plaid/data/plaid-account-model/schema";
import { plaidItems } from "@/features/plaid/data/plaid-item-model/schema";
import { plaidTransactions } from "@/features/plaid/data/plaid-transaction-model/schema";
import {
  buildServiceLayer,
  buildWorkflowLayer,
  type ClientFactoryLayer,
} from "@/foundation/composition";
import { FavaApiError } from "@/foundation/fava";
import { PostgresRedisImpl } from "@/foundation/models/postgres-redis-impl";
import type { Identity } from "@/server/api/identity";
import { createCacheHelper } from "@/shared/cache";
import { logger } from "@/shared/logger";
import { PlaidClient } from "../plaid-client";

/**
 * What Plaid answers when a bank's connection is ended there, and what becomes
 * of it (w31-routine/767), against PostgreSQL. The services, the models and the
 * Plaid SDK are the shipped ones. Plaid is a server in this test, and the
 * ledger service is a stand-in.
 */

jest.mock("@/shared/logger", () => {
  const log = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: () => log,
  };
  return { logger: log };
});
jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (token: string) => token.replace("sealed:", ""),
}));

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const config = {
  ...shippedConfig,
  tempAssetS3: { ...shippedConfig.tempAssetS3, region: "us-east-1" },
};
const LEDGER_ID = "alice/books";
const LEDGER_REPO_ID = 1;
const TOKEN = "access-sandbox-fixture";
const alice: Identity = {
  userId: "user_alice",
  method: "session",
  scopes: new Set(),
};

/** An answer of Plaid's, or what happens instead of one. */
type Answer =
  | "ends it"
  | "ends it, and the answer is lost"
  | [status: number, type: string, code: string];

const plaid = {
  connected: new Set<string>(),
  /** What the next calls get; after them, Plaid works. */
  answers: [] as Answer[],
  calls: 0,
};

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: NodePgDatabase;
let server: Server;
const priorSandbox = PlaidEnvironments.sandbox;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      plaid.calls += 1;
      const answer = (status: number, json: object) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify({ request_id: "req", ...json }));
      };
      const next = plaid.answers.shift() ?? "ends it";
      if (Array.isArray(next)) {
        const [status, error_type, error_code] = next;
        return answer(status, { error_type, error_code, error_message: "" });
      }
      const { access_token } = JSON.parse(body) as { access_token: string };
      const ended = plaid.connected.delete(access_token);
      if (next !== "ends it") return request.socket.destroy();
      return ended
        ? answer(200, {})
        : answer(400, {
            error_type: "ITEM_ERROR",
            error_code: "ITEM_NOT_FOUND",
          });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  PlaidEnvironments.sandbox = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
}, 120_000);

afterAll(async () => {
  PlaidEnvironments.sandbox = priorSandbox;
  await new Promise((resolve) => server.close(resolve));
  await closePool(pool);
  await container?.stop();
}, 60_000);

beforeEach(async () => {
  plaid.connected = new Set([TOKEN]);
  plaid.answers = [];
  plaid.calls = 0;
  await db.execute(sql`truncate ${plaidItems}, ${users} cascade`);
  await db.insert(users).values({
    id: alice.userId,
    email: "alice@example.com",
    ledger_username: "alice",
    ledger_password: "fixture",
  });
  await db.insert(plaidItems).values({
    id: "bank",
    userId: alice.userId,
    ledgerRepoId: LEDGER_REPO_ID,
    itemId: "plaid-item",
    accessToken: `sealed:${TOKEN}`,
    institutionId: "ins_fixture",
    institutionName: "Example Bank",
  });
  await db.insert(plaidAccounts).values({
    id: "account",
    plaidItemId: "bank",
    accountId: "account",
    accountName: "Checking",
    accountType: "depository",
  });
  await db.insert(plaidTransactions).values({
    id: "transaction",
    plaidAccountId: "account",
    transactionId: "transaction",
    date: "2026-12-31",
    amount: "1.00",
    name: "Staged",
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

function buildServer() {
  let exists = true;
  const answer = async () => {
    if (!exists) throw new FavaApiError("missing", 404);
    const ledger = {
      id: LEDGER_REPO_ID,
      full_name: LEDGER_ID,
      created_at: "2026-06-01T09:00:00Z",
    };
    return { data: { success: true, data: ledger } };
  };
  const remove = async () => {
    exists = false;
    return { data: { success: true } };
  };
  const api = {
    ledgers: {
      getLedger: answer,
      listUserLedgers: async () => {
        const { data } = await answer();
        return { data: { ...data, data: [data.data] } };
      },
      deleteLedger: remove,
    },
    admin: { getLedgerByRepoId: answer, deleteUser: remove },
  };
  const cache = createCache();
  const models = new PostgresRedisImpl(db, cache, config);
  const database = { db, models } as never;
  const clients = {
    favaClientFactory: {
      getAdminClient: () => api,
      getPublicApiClient: async () => api,
    },
    giteaClientFactory: {},
    plaidClient: new PlaidClient({
      clientId: "client",
      secret: "fixture-plaid-secret",
      environment: "sandbox",
      webhookUrl: "",
    }),
    sendgrid: {},
    cacheHelper: createCacheHelper(cache),
  } as unknown as ClientFactoryLayer;
  const services = buildServiceLayer({ database, clients, config });
  const workflows = buildWorkflowLayer({ database, clients, services, config });
  // Who may do it is covered elsewhere.
  jest
    .spyOn(services.authorization, "authorizeOrThrow")
    .mockResolvedValue({} as never);
  return { services, workflows };
}

/** Every way that ends a bank, each as its user asks for it. */
const WAYS = {
  "unlinking a bank": () =>
    buildServer().services.plaidItem.unlinkItem(alice, "bank", LEDGER_ID),
  "deleting its ledger": () =>
    buildServer().workflows.ledger.deleteLedger({
      identity: alice,
      ledgerId: LEDGER_ID,
    }),
  "deleting its user's account": () =>
    buildServer().services.account.deleteAccount(alice),
};

/** Nothing of the bank is left here, whatever Plaid answered. */
const expectGoneHere = async () => {
  for (const table of [plaidItems, plaidAccounts, plaidTransactions])
    expect(await db.select().from(table)).toEqual([]);
};
const warnings = () => jest.mocked(logger.warn).mock.calls;

const OUTAGE: Answer = [503, "API_ERROR", "PLANNED_MAINTENANCE"];

describe.each(Object.entries(WAYS))("%s", (_, end) => {
  it.each<[string, Answer[]]>([
    ["is down for a moment", [OUTAGE]],
    ["fails twice", [OUTAGE, [500, "API_ERROR", "INTERNAL_SERVER_ERROR"]]],
    ["is called too often", [[429, "RATE_LIMIT_EXCEEDED", "RATE_LIMIT"]]],
  ])("ends the connection when Plaid %s", async (_case, answers) => {
    plaid.answers = [...answers];

    await end();

    expect([...plaid.connected]).toEqual([]);
    expect(plaid.calls).toBe(answers.length + 1);
    expect(warnings()).toEqual([]);
    await expectGoneHere();
  });

  it("knows that the connection ended when only the answer was lost", async () => {
    plaid.answers = ["ends it, and the answer is lost"];

    await end();

    expect(plaid.calls).toBe(2);
    expect(warnings()).toEqual([]);
    await expectGoneHere();
  });

  it.each<[string, string]>([
    ["ITEM_ERROR", "ITEM_NOT_FOUND"],
    ["ITEM_ERROR", "ITEM_CONCURRENTLY_DELETED"],
    ["INVALID_INPUT", "INVALID_ACCESS_TOKEN"],
  ])("takes %s %s as ended, and asks once", async (type, code) => {
    plaid.answers = [[400, type, code]];

    await end();

    expect(plaid.calls).toBe(1);
    expect(warnings()).toEqual([]);
    await expectGoneHere();
  });

  it.each<[string, number, Answer]>([
    ["goes on failing", 3, OUTAGE],
    ["refuses our keys", 1, [400, "INVALID_INPUT", "INVALID_API_KEYS"]],
    ["refuses for the bank", 1, [400, "ITEM_ERROR", "ITEM_LOGIN_REQUIRED"]],
  ])(
    "is done here and names the connection in the log when Plaid %s",
    async (_case, calls, answer) => {
      plaid.answers = Array<Answer>(5).fill(answer);

      await end();

      expect([...plaid.connected]).toEqual([TOKEN]);
      expect(plaid.calls).toBe(calls);
      expect(warnings()).toEqual([
        [
          expect.stringContaining("may still be connected"),
          expect.objectContaining({
            plaidItemId: "plaid-item",
            error: expect.objectContaining({ errorCode: answer[2] }),
          }),
        ],
      ]);
      const logged = JSON.stringify(
        (["debug", "info", "warn", "error"] as const).map(
          (level) => jest.mocked(logger[level]).mock.calls,
        ),
      );
      expect(logged).not.toContain(TOKEN);
      expect(logged).not.toContain("fixture-plaid-secret");
      await expectGoneHere();
    },
  );
});
