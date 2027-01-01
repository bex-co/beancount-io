import "reflect-metadata";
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
import { config as shippedConfig } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import { users } from "@/features/auth/data/user-model/schema";
import { plaidAccounts } from "@/features/plaid/data/plaid-account-model/schema";
import { plaidItems } from "@/features/plaid/data/plaid-item-model/schema";
import { plaidTransactions } from "@/features/plaid/data/plaid-transaction-model/schema";
import { paidCustomers } from "@/features/stripe/data/paid-customer-model/schema";
import {
  buildServiceLayer,
  buildWorkflowLayer,
  type ClientFactoryLayer,
} from "@/foundation/composition";
import { FavaApiError } from "@/foundation/fava";
import { PostgresRedisImpl } from "@/foundation/models/postgres-redis-impl";
import type { Identity } from "@/server/api/identity";
import { CACHE_KEYS, createCacheHelper, TTL } from "@/shared/cache";
import { logger } from "@/shared/logger";

/**
 * Whose bank connections end with an account (w31-routine/765), against
 * PostgreSQL. The services, the models and the authorization decision are the
 * shipped ones. The ledger service, Plaid and Stripe are stand-ins.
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
  decryptToken: (token: string) => {
    if (token.startsWith("unreadable")) throw new Error("wrong key");
    return token;
  },
}));

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const config = {
  ...shippedConfig,
  tempAssetS3: { ...shippedConfig.tempAssetS3, region: "us-east-1" },
};
const ALICE = "user_alice";
const alice: Identity = {
  userId: ALICE,
  method: "session",
  scopes: new Set(),
};

/** Every ledger the host has: its repository ID, and its `owner/name`. */
const LEDGERS: [number, string][] = [
  [1, "alice/books"],
  [2, "alice/travel"],
  [77, "bob/shared"],
  [78, "bob/alice"],
];
/** A ledger that was deleted long ago, and left a bank behind. */
const GONE_LONG_AGO = 99;
/** Every bank, by its token: who linked it, and to which ledger. */
const BANKS: Record<string, [user: string, ledgerRepoId: number]> = {
  "alice-books": [ALICE, 1],
  "bob-books": ["user_bob", 1],
  "carol-books": ["user_carol", 1],
  "bob-travel": ["user_bob", 2],
  "alice-shared": [ALICE, 77],
  "bob-shared": ["user_bob", 77],
  "carol-bob-alice": ["user_carol", 78],
  "dave-left-behind": ["user_dave", GONE_LONG_AGO],
};
/** What ends with Alice's account, and what does not. */
const ENDS = [
  "alice-books",
  "alice-shared",
  "bob-books",
  "bob-travel",
  "carol-books",
];
const STAYS = ["bob-shared", "carol-bob-alice", "dave-left-behind"];

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: NodePgDatabase;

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

const link = async (bank: string, [userId, ledgerRepoId]: [string, number]) => {
  await db.insert(plaidItems).values({
    id: bank,
    userId,
    ledgerRepoId,
    itemId: `item-${bank}`,
    accessToken: bank,
    institutionId: "ins_fixture",
    institutionName: "Example Bank",
  });
  await db.insert(plaidAccounts).values({
    id: `account-${bank}`,
    plaidItemId: bank,
    accountId: bank,
    accountName: bank,
    accountType: "depository",
  });
  await db.insert(plaidTransactions).values({
    id: `transaction-${bank}`,
    plaidAccountId: `account-${bank}`,
    transactionId: bank,
    date: "2026-12-31",
    amount: "1.00",
    name: bank,
  });
};

beforeEach(async () => {
  await db.execute(
    sql`truncate ${plaidItems}, ${users}, ${paidCustomers} cascade`,
  );
  await db.insert(users).values(
    ["alice", "bob", "carol", "dave"].map((name) => ({
      id: `user_${name}`,
      email: `${name}@example.com`,
      ledger_username: name,
      ledger_password: "fixture",
    })),
  );
  await db
    .insert(paidCustomers)
    .values({ userId: ALICE, stripeCustomerId: "cus_1", clientId: "web" });
  for (const [bank, binding] of Object.entries(BANKS))
    await link(bank, binding);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

function buildServer() {
  const host = {
    repos: new Map(LEDGERS),
    hasAlice: true,
    /** What the list of Alice's ledgers answers instead of them. */
    listAnswers: undefined as number | undefined,
    /** Runs when Alice is purged, before anything is removed. */
    onPurge: async () => {},
    /** Fails the purge after it has been done, as a lost answer does. */
    losesPurgeAnswer: false,
    /** What looking for a ledger that is gone answers. */
    goneAnswers: 404,
    /** A ledger that is there, and that Gitea cannot render. */
    broken: undefined as number | undefined,
  };
  const ok = (data?: unknown) => ({ data: { success: true, data } });
  const view = (id: number) => ({
    id,
    full_name: host.repos.get(id),
    created_at: "2026-06-01T09:00:00Z",
  });
  const ledgersOf = (owner: string) =>
    [...host.repos.keys()].filter((id) =>
      host.repos.get(id)!.toLowerCase().startsWith(`${owner}/`),
    );
  const api = {
    ledgers: {
      listUserLedgers: async (owner: string) => {
        if (host.listAnswers) throw new FavaApiError("no", host.listAnswers);
        if (!host.hasAlice) throw new FavaApiError("missing", 404);
        return ok(ledgersOf(owner).map(view));
      },
      getLedger: async (owner: string, name: string) => {
        for (const [id, fullName] of host.repos)
          if (fullName === `${owner}/${name}`) return ok(view(id));
        throw new FavaApiError("missing", 404);
      },
      deleteLedger: async (owner: string, name: string) => {
        for (const [id, fullName] of host.repos)
          if (fullName === `${owner}/${name}`) host.repos.delete(id);
        return ok();
      },
    },
    admin: {
      getLedgerByRepoId: async (id: number) => {
        if (!host.repos.has(id))
          throw new FavaApiError("no answer", host.goneAnswers);
        if (id === host.broken) throw new FavaApiError("broken", 500);
        return ok(view(id));
      },
      deleteUser: async (owner: string) => {
        if (!host.hasAlice) throw new FavaApiError("missing", 404);
        await host.onPurge();
        ledgersOf(owner).forEach((id) => host.repos.delete(id));
        host.hasAlice = false;
        if (host.losesPurgeAnswer)
          throw new FavaApiError("late", undefined, undefined, true);
      },
    },
  };
  /** The banks ended at Plaid, in order; `removeItem` may be made to fail. */
  const ended: string[] = [];
  const removeItem = jest.fn(async (token: string) => {
    ended.push(token);
  });
  const cache = createCache();
  const models = new PostgresRedisImpl(db, cache, config);
  const database = { db, models } as never;
  const clients = {
    favaClientFactory: {
      getAdminClient: () => api,
      getPublicApiClient: async () => api,
    },
    giteaClientFactory: {},
    plaidClient: { removeItem },
    sendgrid: {},
    cacheHelper: createCacheHelper(cache),
  } as unknown as ClientFactoryLayer;
  const services = buildServiceLayer({ database, clients, config });
  const workflows = buildWorkflowLayer({ database, clients, services, config });
  const listSubscriptions = jest
    .spyOn(services.stripe, "listSubscriptions")
    .mockResolvedValue([]);
  return {
    host,
    models,
    cache,
    ended,
    removeItem,
    listSubscriptions,
    services,
    workflows,
    recorded: () => cache.get(CACHE_KEYS.auth.accountPurgeByUser(ALICE)),
    deleteAccount: () => services.account.deleteAccount(alice),
  };
}

/** The banks left, each with its account and its transaction or not at all. */
const banks = async () => {
  const rows = (await db.select().from(plaidItems)).map(({ id }) => id).sort();
  const accounts = await db.select().from(plaidAccounts);
  const transactions = await db.select().from(plaidTransactions);
  expect(accounts.map(({ accountId }) => accountId).sort()).toEqual(rows);
  expect(transactions.map(({ name }) => name).sort()).toEqual(rows);
  return rows;
};
const people = async () =>
  (await db.select().from(users)).map((user) => user.ledger_username).sort();
const ALL = Object.keys(BANKS).sort();
const EVERYONE = ["alice", "bob", "carol", "dave"];
const OTHERS = ["bob", "carol", "dave"];
const OUTAGE = { category: "SERVICE_UNAVAILABLE" };

describe("deleting an account", () => {
  it("ends every bank on its ledgers, whoever linked it, and its own elsewhere", async () => {
    const f = buildServer();

    await expect(f.deleteAccount()).resolves.toBe(true);

    expect([...f.ended].sort()).toEqual(ENDS);
    expect(await banks()).toEqual(STAYS);
    expect(await people()).toEqual(OTHERS);
  });

  it("is not stopped by banks that Plaid does not know, or whose token cannot be read", async () => {
    const f = buildServer();
    await link("unreadable-books", ["user_dave", 1]);
    f.removeItem.mockRejectedValue(new Error("ITEM_NOT_FOUND"));

    await expect(f.deleteAccount()).resolves.toBe(true);

    expect(f.removeItem.mock.calls.flat().sort()).toEqual(ENDS);
    expect(await banks()).toEqual(STAYS);
  });

  it("ends nothing while the purge fails", async () => {
    const f = buildServer();
    f.host.onPurge = async () => {
      throw new FavaApiError("no", 503);
    };

    await expect(f.deleteAccount()).rejects.toThrow();

    expect(f.ended).toEqual([]);
    expect(await banks()).toEqual(ALL);
    expect(await people()).toEqual(EVERYONE);
  });

  it("leaves the banks on a ledger that went to someone else before the purge", async () => {
    const f = buildServer();
    f.host.onPurge = async () => {
      f.host.repos.set(2, "bob/travel");
    };

    await f.deleteAccount();

    expect(f.ended).not.toContain("bob-travel");
    expect(await banks()).toEqual(["bob-travel", ...STAYS].sort());
  });

  it("ends a bank that was linked after the purge", async () => {
    const f = buildServer();
    f.listSubscriptions.mockImplementation(async () => {
      await link("dave-travel", ["user_dave", 2]);
      return [];
    });

    await f.deleteAccount();

    expect([...f.ended].sort()).toEqual([...ENDS, "dave-travel"].sort());
    expect(await banks()).toEqual(STAYS);
  });
});

describe("deleting an account whose ledgers cannot be listed", () => {
  it("finds them through the banks, and leaves every other ledger's", async () => {
    const f = buildServer();
    f.host.listAnswers = 500;
    f.host.repos.set(2, "Alice/travel");
    f.listSubscriptions.mockRejectedValueOnce(new Error("Stripe is down"));

    await expect(f.deleteAccount()).rejects.toThrow("Stripe is down");
    const recorded = (await f.recorded()) as { ledgerId: string }[];
    expect(recorded.map(({ ledgerId }) => ledgerId).sort()).toEqual([
      "Alice/travel",
      "alice/books",
    ]);

    f.host.listAnswers = undefined;
    await expect(f.deleteAccount()).resolves.toBe(true);
    expect([...f.ended].sort()).toEqual(ENDS);
    expect(await banks()).toEqual(STAYS);
  });

  it("names a ledger that cannot be read either, and leaves its banks", async () => {
    const f = buildServer();
    f.host.listAnswers = 500;
    f.host.broken = 1;

    await expect(f.deleteAccount()).resolves.toBe(true);

    expect(await banks()).toEqual(
      ["bob-books", "carol-books", ...STAYS].sort(),
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ userId: ALICE, ledgerRepoIds: [1] }),
    );
  });
});

describe("a repeated deletion", () => {
  /** What one that stopped after the purge leaves: everything but ledgers. */
  const expectStopped = async (f: ReturnType<typeof buildServer>) => {
    expect(f.host.hasAlice).toBe(false);
    expect(f.ended).toEqual([]);
    expect(await banks()).toEqual(ALL);
    expect(await people()).toEqual(EVERYONE);
  };
  const expectFinished = async (f: ReturnType<typeof buildServer>) => {
    await expect(f.deleteAccount()).resolves.toBe(true);
    expect([...f.ended].sort()).toEqual(ENDS);
    expect(await banks()).toEqual(STAYS);
    expect(await people()).toEqual(OTHERS);
    expect(await f.recorded()).toBeUndefined();
  };

  it("finishes one that stopped at billing, after the purge", async () => {
    const f = buildServer();
    f.listSubscriptions.mockRejectedValueOnce(new Error("Stripe is down"));

    await expect(f.deleteAccount()).rejects.toThrow("Stripe is down");
    await expectStopped(f);
    const kept = await f.cache.ttl(CACHE_KEYS.auth.accountPurgeByUser(ALICE));
    expect(kept! - Date.now()).toBeGreaterThan(29 * TTL.HOUR_24);

    await expectFinished(f);
  });

  it("finishes one that never heard that the purge was done", async () => {
    const f = buildServer();
    f.host.losesPurgeAnswer = true;

    await expect(f.deleteAccount()).rejects.toMatchObject({ timedOut: true });
    await expectStopped(f);

    await expectFinished(f);
  });

  it("finishes one that could not tell whether the ledgers are gone", async () => {
    const f = buildServer();
    f.host.goneAnswers = 503;

    await expect(f.deleteAccount()).rejects.toMatchObject(OUTAGE);
    await expectStopped(f);

    f.host.goneAnswers = 404;
    await expectFinished(f);
  });

  it.each(["getByLedgerRepoId", "deleteByLedgerRepoId"] as const)(
    "finishes one whose %s failed for a ledger",
    async (query) => {
      const f = buildServer();
      jest
        .spyOn(f.models.plaidItem, query)
        .mockRejectedValueOnce(new Error("connection terminated"));

      await expect(f.deleteAccount()).rejects.toMatchObject(OUTAGE);
      // The other ledger's banks are done; the user keeps their own until then.
      expect(await banks()).toEqual(ALL.filter((id) => id !== "bob-travel"));
      expect(await people()).toEqual(EVERYONE);

      await expect(f.deleteAccount()).resolves.toBe(true);
      expect([...new Set(f.ended)].sort()).toEqual(ENDS);
      expect(await banks()).toEqual(STAYS);
      expect(await people()).toEqual(OTHERS);
    },
  );

  it("leaves a ledger that its owner gave away after a refused purge", async () => {
    const f = buildServer();
    f.host.onPurge = async () => {
      throw new FavaApiError("no", 503);
    };
    await expect(f.deleteAccount()).rejects.toThrow();

    f.host.onPurge = async () => {};
    f.host.repos.set(2, "bob/travel");
    await expect(f.deleteAccount()).resolves.toBe(true);

    expect([...f.ended].sort()).toEqual(
      ENDS.filter((bank) => bank !== "bob-travel"),
    );
    expect(await banks()).toEqual(["bob-travel", ...STAYS].sort());
  });
});

it("an account whose ledgers cannot be recorded is deleted with every bank on them", async () => {
  const f = buildServer();
  jest.spyOn(f.cache, "set").mockRejectedValue(new Error("Redis is down"));

  await expect(f.deleteAccount()).resolves.toBe(true);

  expect([...f.ended].sort()).toEqual(ENDS);
  expect(await banks()).toEqual(STAYS);
});

it("deleting one ledger also ends a bank that is linked while its others end", async () => {
  const f = buildServer();
  jest
    .spyOn(f.services.authorization, "authorizeOrThrow")
    .mockResolvedValue({} as never);
  f.removeItem.mockImplementationOnce(async (token) => {
    f.ended.push(token);
    await link("dave-books", ["user_dave", 1]);
  });

  await f.workflows.ledger.deleteLedger({
    identity: alice,
    ledgerId: "alice/books",
  });

  const books = ["alice-books", "bob-books", "carol-books"];
  expect([...f.ended].sort()).toEqual([...books, "dave-books"]);
  expect(await banks()).toEqual(ALL.filter((bank) => !books.includes(bank)));
});
