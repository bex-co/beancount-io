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

/**
 * A bank that is being linked while its ledger or an account is deleted
 * (w31-routine/768), against PostgreSQL. The services and the models are the
 * shipped ones. The ledger service, Plaid and the authorization decision are
 * stand-ins.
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
  encryptToken: (token: string) => `sealed:${token}`,
  decryptToken: (token: string) => token.replace("sealed:", ""),
}));
// Asked for the accounts of a new bank; it is a billed call.
jest.mock("@/features/llm/utils/suggest-account-mapping", () => ({
  suggestAccountMapping: async () => {
    throw new Error("no model here");
  },
}));

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const config = {
  ...shippedConfig,
  tempAssetS3: { ...shippedConfig.tempAssetS3, region: "us-east-1" },
};
const identityOf = (name: string): Identity => ({
  userId: `user_${name}`,
  method: "session",
  scopes: new Set(),
});
const alice = identityOf("alice");
const bob = identityOf("bob");
/** Alice's ledger, of which Bob is a member. */
const BOOKS = "alice/books";
/** Carol's, of which Alice is a member. */
const SHARED = "carol/shared";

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

beforeEach(async () => {
  await db.execute(sql`truncate ${plaidItems}, ${users} cascade`);
  await db.insert(users).values(
    ["alice", "bob", "carol"].map((name) => ({
      id: `user_${name}`,
      email: `${name}@example.com`,
      ledger_username: name,
      ledger_password: "fixture",
    })),
  );
});

/** What opens each gate, so that a test that fails leaves no lock behind. */
const gates: Array<() => void> = [];
afterEach(() => {
  gates.splice(0).forEach((open) => open());
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

/** A promise that the test settles. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  gates.push(open);
  return { open, opened };
}

function buildServer() {
  const host = {
    repos: new Map([
      [1, BOOKS],
      [2, SHARED],
    ]),
    /** What the question whether a ledger is there fails with. */
    lookupFails: undefined as Error | undefined,
  };
  const ok = (data?: unknown) => ({ data: { success: true, data } });
  const view = (id: number) => {
    const full_name = host.repos.get(id);
    if (!full_name) throw new FavaApiError("missing", 404);
    return { id, full_name, created_at: "2026-06-01T09:00:00Z" };
  };
  const idsOf = (prefix: string) =>
    [...host.repos.keys()].filter((id) =>
      host.repos.get(id)!.startsWith(prefix),
    );
  const api = {
    ledgers: {
      getLedger: async (owner: string, name: string) =>
        ok(view(idsOf(`${owner}/${name}`)[0])),
      listUserLedgers: async (owner: string) =>
        ok(idsOf(`${owner}/`).map(view)),
      deleteLedger: async (owner: string, name: string) => {
        idsOf(`${owner}/${name}`).forEach((id) => host.repos.delete(id));
        return ok();
      },
    },
    admin: {
      getLedgerByRepoId: async (id: number) => {
        if (host.lookupFails) throw host.lookupFails;
        return ok(view(id));
      },
      deleteUser: async (owner: string) => {
        idsOf(`${owner}/`).forEach((id) => host.repos.delete(id));
      },
    },
  };

  const plaid = {
    /** The banks that are connected at Plaid, by their token. */
    connected: new Set<string>(),
    /** Every call that ends one, in order. */
    ended: [] as string[],
    /** Run while Plaid answers that question. */
    onInstitution: async () => {},
    onAccounts: async () => {},
    onEnd: async (_token: string) => {},
  };
  const plaidClient = {
    exchangePublicToken: async (bank: string) => {
      plaid.connected.add(`access-${bank}`);
      return { accessToken: `access-${bank}`, itemId: `plaid-${bank}` };
    },
    getItem: async (token: string) => ({
      institutionId: `ins-${token}`,
      error: null,
    }),
    getInstitution: async () => {
      await plaid.onInstitution();
      return { name: "Example Bank" };
    },
    getAccounts: async (token: string) => {
      await plaid.onAccounts();
      return [
        {
          accountId: `checking-${token}`,
          name: "Checking",
          type: "depository",
          subtype: null,
          mask: null,
          currency: "USD",
        },
      ];
    },
    removeItem: async (token: string) => {
      plaid.ended.push(token);
      await plaid.onEnd(token);
      plaid.connected.delete(token);
    },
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
    plaidClient,
    sendgrid: {},
    cacheHelper: createCacheHelper(cache),
  } as unknown as ClientFactoryLayer;
  const services = buildServiceLayer({ database, clients, config });
  const workflows = buildWorkflowLayer({ database, clients, services, config });
  // Who may do it is covered elsewhere.
  jest
    .spyOn(services.authorization, "authorizeOrThrow")
    .mockResolvedValue({} as never);
  return {
    host,
    plaid,
    models,
    /** What follows the user's sign-in at the bank in Plaid's window. */
    link: (who: Identity, ledgerId: string, bank = "new") =>
      services.plaidItem.exchangePublicToken(who, ledgerId, bank),
    deleteLedger: () =>
      workflows.ledger.deleteLedger({ identity: alice, ledgerId: BOOKS }),
    deleteAccount: () => services.account.deleteAccount(alice),
  };
}
type Server = ReturnType<typeof buildServer>;

/** The banks that are stored, each with its accounts. */
const stored = async () => {
  const banks = await db.select().from(plaidItems);
  const accounts = await db.select().from(plaidAccounts);
  return banks.map(({ id, itemId }) => [
    itemId,
    accounts.filter((account) => account.plaidItemId === id).length,
  ]);
};
const people = async () =>
  (await db.select().from(users)).map((user) => user.ledger_username).sort();
const logged = (level: "warn" | "error") =>
  jest.mocked(logger[level]).mock.calls;

const LEDGER_GONE = { category: "NOT_FOUND", metadata: { resource: "Ledger" } };
const ACCOUNT_GONE = { category: "NOT_FOUND", metadata: { resource: "User" } };

/** What is deleted, who links a bank meanwhile, and what that user reads. */
const DELETIONS: [
  string,
  {
    link: (server: Server) => Promise<unknown>;
    remove: (server: Server) => Promise<unknown>;
    answer: object;
  },
][] = [
  [
    "its ledger",
    {
      link: (server) => server.link(bob, BOOKS),
      remove: (server) => server.deleteLedger(),
      answer: LEDGER_GONE,
    },
  ],
  [
    "the account of its ledger's owner",
    {
      link: (server) => server.link(bob, BOOKS),
      remove: (server) => server.deleteAccount(),
      answer: LEDGER_GONE,
    },
  ],
  [
    "its own user's account",
    {
      link: (server) => server.link(alice, SHARED),
      remove: (server) => server.deleteAccount(),
      answer: ACCOUNT_GONE,
    },
  ],
];

describe.each(DELETIONS)(
  "a bank that is being linked while %s is deleted",
  (_what, { link, remove, answer }) => {
    it("is not stored after the clean-up, and ends at Plaid", async () => {
      const server = buildServer();
      // After the ledger was checked, and before the bank is stored.
      server.plaid.onInstitution = async () => void (await remove(server));

      await expect(link(server)).rejects.toMatchObject(answer);

      expect(await stored()).toEqual([]);
      expect([...server.plaid.connected]).toEqual([]);
    });

    it("says what is gone also when the clean-up ended the bank", async () => {
      const server = buildServer();
      // The bank is stored by then.
      server.plaid.onAccounts = async () => {
        expect(await stored()).toHaveLength(1);
        await remove(server);
      };

      await expect(link(server)).rejects.toMatchObject(answer);

      expect(await stored()).toEqual([]);
      expect([...server.plaid.connected]).toEqual([]);
    });

    it("is not stored either when Plaid does not end it, and the log names it", async () => {
      const server = buildServer();
      server.plaid.onInstitution = async () => void (await remove(server));
      server.plaid.onEnd = async () => {
        throw new Error("Plaid is down");
      };

      await expect(link(server)).rejects.toMatchObject(answer);

      expect(await stored()).toEqual([]);
      expect(logged("warn")).toEqual([
        [
          expect.stringContaining("may still be connected"),
          expect.objectContaining({ plaidItemId: "plaid-new" }),
        ],
      ]);
      expect(JSON.stringify(logged("warn"))).not.toContain("access-new");
    });
  },
);

describe("a link that is fine", () => {
  it.each<[string, Error | undefined]>([
    ["is there", undefined],
    ["cannot be asked for, by its status", new FavaApiError("no", 503)],
    ["cannot be asked for, without an answer", new Error("fetch failed")],
  ])("stays when its ledger %s", async (_how, lookupFails) => {
    const server = buildServer();
    server.host.lookupFails = lookupFails;

    await expect(server.link(bob, BOOKS)).resolves.toMatchObject({
      itemId: "plaid-new",
      status: "active",
    });

    expect(await stored()).toEqual([["plaid-new", 1]]);
    expect(server.plaid.ended).toEqual([]);
    expect([...server.plaid.connected]).toEqual(["access-new"]);
  });

  it("keeps its own error when only its accounts could not be read", async () => {
    const server = buildServer();
    server.plaid.onAccounts = async () => {
      throw new Error("Plaid is down");
    };

    await expect(server.link(bob, BOOKS)).rejects.toThrow("Plaid is down");

    expect(await stored()).toEqual([["plaid-new", 0]]);
    expect(server.plaid.ended).toEqual([]);
  });
});

describe("deleting an account", () => {
  it("ends a bank that its user links while the others are being ended", async () => {
    const server = buildServer();
    await server.link(alice, SHARED, "old");
    server.plaid.onEnd = async (token) => {
      if (token === "access-old") await server.link(alice, SHARED);
    };

    await expect(server.deleteAccount()).resolves.toBe(true);

    expect(server.plaid.ended).toEqual(["access-old", "access-new"]);
    expect(await stored()).toEqual([]);
    expect(await people()).toEqual(["bob", "carol"]);
  });

  it("is finished also when Plaid does not end that bank", async () => {
    const server = buildServer();
    await server.link(alice, SHARED, "old");
    server.plaid.onEnd = async (token) => {
      if (token === "access-old") await server.link(alice, SHARED);
      throw new Error("Plaid is down");
    };

    await expect(server.deleteAccount()).resolves.toBe(true);

    expect(server.plaid.ended).toEqual(["access-old", "access-new"]);
    expect(await stored()).toEqual([]);
    expect(await people()).toEqual(["bob", "carol"]);
  });

  it("waits for a bank that is being stored, and ends it", async () => {
    const server = buildServer();
    const { plaidItem } = server.models;
    const create = plaidItem.create.bind(plaidItem);
    const inserted = gate();
    const commit = gate();
    jest.spyOn(plaidItem, "create").mockImplementation(async (...args) => {
      const item = await create(...args);
      inserted.open();
      await commit.opened;
      return item;
    });
    const deleted = gate();
    server.plaid.onAccounts = () => deleted.opened;
    const link = server.link(alice, SHARED);
    const refused = expect(link).rejects.toMatchObject(ACCOUNT_GONE);
    await inserted.opened;

    const deletion = server.deleteAccount();
    await waitUntilBlocked();
    commit.open();

    await expect(deletion).resolves.toBe(true);
    expect(server.plaid.ended).toEqual(["access-new"]);
    expect(await stored()).toEqual([]);
    deleted.open();
    await refused;
    expect([...server.plaid.connected]).toEqual([]);
  });

  it("lets no bank in once it deletes the rows", async () => {
    const server = buildServer();
    const { plaidItem } = server.models;
    const deleteRows = plaidItem.deleteByUserId.bind(plaidItem);
    const rowsDeleted = gate();
    const commit = gate();
    jest
      .spyOn(plaidItem, "deleteByUserId")
      .mockImplementation(async (...args) => {
        await deleteRows(...args);
        rowsDeleted.open();
        await commit.opened;
      });
    const deletion = server.deleteAccount();
    await rowsDeleted.opened;

    const refused = expect(server.link(alice, SHARED)).rejects.toMatchObject(
      ACCOUNT_GONE,
    );
    await waitUntilBlocked();
    commit.open();

    await expect(deletion).resolves.toBe(true);
    await refused;
    expect(await stored()).toEqual([]);
    expect(server.plaid.ended).toEqual(["access-new"]);
  });
});

it("a bank whose row goes unseen with its ledger's ends also when the ledger cannot be asked for", async () => {
  const server = buildServer();
  server.host.lookupFails = new FavaApiError("no", 503);
  const { plaidItem } = server.models;
  const deleteRows = plaidItem.deleteByLedgerRepoId.bind(plaidItem);
  const isChecked = gate();
  const lookedLast = gate();
  const isStored = gate();
  const deleted = gate();
  server.plaid.onInstitution = async () => {
    isChecked.open();
    await lookedLast.opened;
  };
  server.plaid.onAccounts = async () => {
    isStored.open();
    await deleted.opened;
  };
  jest
    .spyOn(plaidItem, "deleteByLedgerRepoId")
    .mockImplementation(async (...args) => {
      lookedLast.open();
      await isStored.opened;
      await deleteRows(...args);
    });
  const refused = expect(server.link(bob, BOOKS)).rejects.toMatchObject({
    category: "NOT_FOUND",
  });
  await isChecked.opened;

  await server.deleteLedger();
  deleted.open();
  await refused;

  expect(await stored()).toEqual([]);
  expect([...server.plaid.connected]).toEqual([]);
});

// Ending one connection to a bank may end the user's others to it, so the rule of
// w31-routine/771 holds after a deletion as well (w31-routine/775).
describe("a bank whose user has one on another ledger too", () => {
  const connectElsewhere = async (
    server: Server,
    who: Identity,
    ledgerRepoId: number,
    institutionId = "ins-access-new",
  ) => {
    server.plaid.connected.add("access-other");
    await db.insert(plaidItems).values({
      id: "other",
      userId: who.userId,
      ledgerRepoId,
      itemId: "plaid-other",
      accessToken: "sealed:access-other",
      institutionId,
      institutionName: "Example Bank",
    });
  };

  it("stays connected at Plaid when it is the same bank, and the log names it", async () => {
    const server = buildServer();
    await connectElsewhere(server, bob, 2);
    server.plaid.onInstitution = async () => void (await server.deleteLedger());

    await expect(server.link(bob, BOOKS)).rejects.toMatchObject(LEDGER_GONE);

    expect(await stored()).toEqual([["plaid-other", 0]]);
    expect(server.plaid.ended).toEqual([]);
    expect(logged("warn")).toEqual([
      [
        expect.stringContaining("stays connected at Plaid"),
        expect.objectContaining({ plaidItemId: "plaid-new" }),
      ],
    ]);
    expect(JSON.stringify(logged("warn"))).not.toMatch(/"access-|sealed/);
  });

  it("is ended when that is another bank", async () => {
    const server = buildServer();
    await connectElsewhere(server, bob, 2, "ins-another");
    server.plaid.onInstitution = async () => void (await server.deleteLedger());

    await expect(server.link(bob, BOOKS)).rejects.toMatchObject(LEDGER_GONE);

    expect(server.plaid.ended).toEqual(["access-new"]);
  });

  it("is ended when it is somebody else who has the same bank", async () => {
    const server = buildServer();
    await connectElsewhere(server, alice, 2);
    server.plaid.onInstitution = async () => void (await server.deleteLedger());

    await expect(server.link(bob, BOOKS)).rejects.toMatchObject(LEDGER_GONE);

    expect(server.plaid.ended).toEqual(["access-new"]);
  });

  it("is ended when the user's account is deleted, and the other with it", async () => {
    const server = buildServer();
    await connectElsewhere(server, alice, 1);
    server.plaid.onInstitution = async () =>
      void (await server.deleteAccount());

    await expect(server.link(alice, SHARED)).rejects.toMatchObject(
      ACCOUNT_GONE,
    );

    expect(await stored()).toEqual([]);
    expect([...server.plaid.connected]).toEqual([]);
  });
});

/** Until a session waits for a lock that another one holds. */
async function waitUntilBlocked() {
  for (let i = 0; i < 500; i += 1) {
    const { rows } = await db.execute(
      sql`select 1 from pg_stat_activity where wait_event_type = 'Lock'`,
    );
    if (rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Nothing waited for a lock within 5 seconds");
}
