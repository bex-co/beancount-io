import "reflect-metadata";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { config } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import type { DbExecutor } from "@/drizzle/drizzle";
import { users } from "@/features/auth/data/user-model/schema";
import { PlaidAccountPostgresModel } from "@/features/plaid/data/plaid-account-model";
import { plaidAccounts } from "@/features/plaid/data/plaid-account-model/schema";
import { PlaidItemPostgresModel } from "@/features/plaid/data/plaid-item-model";
import { plaidItems } from "@/features/plaid/data/plaid-item-model/schema";
import { PlaidSyncLogPostgresModel } from "@/features/plaid/data/plaid-sync-log-model";
import { PlaidTransactionPostgresModel } from "@/features/plaid/data/plaid-transaction-model";
import { plaidTransactions } from "@/features/plaid/data/plaid-transaction-model/schema";
import { buildServiceLayer, type AppLayers } from "@/foundation/composition";
import { systemIdentity } from "@/server/api/identity";
import { BadUserInputError } from "@/shared/errors";

/**
 * Two updates of one bank's accounts that meet (w31-routine/756), against
 * PostgreSQL. The services are the shipped ones; Plaid, the ledger and the
 * authorization decision are not.
 */

jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (token: string) => token,
  encryptToken: (token: string) => token,
}));
// Asked for an account that the bank newly shares; it is a billed call.
jest.mock("@/features/llm/utils/suggest-account-mapping", () => ({
  suggestAccountMapping: async () => {
    throw new Error("no model here");
  },
}));

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const LEDGER_ID = "o/l";
const LEDGER_REPO_ID = 42;
const LEDGER = {
  data: { success: true, data: { id: LEDGER_REPO_ID, full_name: LEDGER_ID } },
};
const BANK = "bank";
const me = systemIdentity("user_fixture");

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: DbExecutor;

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
  // No bank is linked for a user without an account (w31-routine/768).
  await db.insert(users).values({
    id: me.userId,
    email: "fixture@example.com",
    ledger_username: "fixture",
    ledger_password: "fixture",
  });
}, 120_000);

afterAll(async () => {
  await closePool(pool);
  await container?.stop();
}, 60_000);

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

/** An account with one transaction that waits for its user. */
async function addAccount(accountId: string, plaidItemId = BANK) {
  const { id } = await new PlaidAccountPostgresModel().create(db, {
    plaidItemId,
    accountId,
    accountName: accountId,
    accountType: "depository",
  });
  await new PlaidTransactionPostgresModel().create(db, {
    plaidAccountId: id,
    transactionId: `charge-${accountId}`,
    date: new Date("2026-12-30"),
    amount: "12.5",
    name: "Example Grocer",
    isPending: false,
  });
}

beforeEach(async () => {
  await db.execute(sql`truncate ${plaidItems} cascade`);
  await addBank(BANK);
  await addAccount("checking");
  await addAccount("savings");
});

/** What opens each gate, so that a test that fails leaves no lock behind. */
const gates: Array<() => void> = [];
afterEach(() => {
  gates.splice(0).forEach((open) => open());
  jest.restoreAllMocks();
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

/** The server over a Plaid whose user shares `accounts` at present. */
function buildServer() {
  const plaid = {
    accounts: ["checking", "savings"],
    /** How often Plaid was asked for the accounts. */
    asked: 0,
    /** Runs once Plaid has its answer to that question, and before it is here. */
    onTheWay: undefined as ((question: number) => unknown) | undefined,
  };
  const plaidClient = {
    exchangePublicToken: async () => ({
      accessToken: "linked",
      itemId: "item-linked",
    }),
    getItem: async () => ({ institutionId: "ins-linked", error: null }),
    getInstitution: async () => ({ name: "Example Bank" }),
    getAccounts: async () => {
      const question = ++plaid.asked;
      const answer = plaid.accounts.map((accountId) => ({
        accountId,
        name: accountId,
        type: "depository",
        subtype: null,
        mask: null,
        currency: "USD",
      }));
      await plaid.onTheWay?.(question);
      return answer;
    },
    transactionsSync: async () => ({
      added: [],
      modified: [],
      removed: [],
      nextCursor: "after",
      hasMore: false,
    }),
  };
  const layers = {
    database: {
      db,
      models: {
        plaidItem: new PlaidItemPostgresModel(),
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
  } as unknown as AppLayers;
  layers.services = buildServiceLayer({
    ...layers,
    config: {
      ...config,
      tempAssetS3: { ...config.tempAssetS3, region: "us-east-1" },
    },
  });
  jest
    .spyOn(layers.services.authorization, "authorizeOrThrow")
    .mockResolvedValue({} as never);
  const { plaidItem, plaidSync } = layers.services;

  return {
    plaid,
    /** What follows the user's choice in Plaid's window. */
    reconcile: () => plaidItem.reconcileItemAccounts(me, BANK, LEDGER_ID),
    /** It only adds accounts. */
    sync: (bank = BANK) =>
      plaidSync.syncItemTransactions(me, bank, "manual", LEDGER_ID),
    link: () => plaidItem.exchangePublicToken(me, LEDGER_ID, "public"),
  };
}

/** The bank's accounts, each with its transactions that wait for the user. */
const stored = async (bank = BANK) => {
  const rows = await db
    .select({
      account: plaidAccounts.accountId,
      staged: plaidTransactions.transactionId,
    })
    .from(plaidAccounts)
    .leftJoin(
      plaidTransactions,
      eq(plaidTransactions.plaidAccountId, plaidAccounts.id),
    )
    .where(eq(plaidAccounts.plaidItemId, bank))
    .orderBy(asc(plaidAccounts.accountId));
  return rows.map(({ account, staged }) => [account, staged]);
};
const CHECKING = ["checking", "charge-checking"];
const SAVINGS = ["savings", "charge-savings"];
const CARD = ["card", null];

describe("two updates of one bank's accounts", () => {
  it("both work when they meet, and change what the user chose once", async () => {
    const server = buildServer();
    server.plaid.accounts = ["checking", "card"];
    // Neither has written anything when Plaid's answer reaches them.
    const bothAsked = gate();
    server.plaid.onTheWay = (question) => {
      if (question === 2) bothAsked.open();
      return bothAsked.opened;
    };

    const results = await Promise.all([server.reconcile(), server.reconcile()]);

    const total = (key: "addedCount" | "removedCount") =>
      results.reduce((sum, result) => sum + result[key], 0);
    expect(total("addedCount")).toBe(1);
    expect(total("removedCount")).toBe(1);
    expect(await stored()).toEqual([CARD, CHECKING]);
  });

  it("keep an account that the user took back while an older answer was on its way", async () => {
    const server = buildServer();
    const late = gate();
    server.plaid.onTheWay = (question) => question === 1 && late.opened;
    server.plaid.accounts = ["checking"];
    const first = server.reconcile();
    await waitUntilAsked(server);

    server.plaid.accounts = ["checking", "savings"];
    await server.reconcile();
    late.open();

    expect(await first).toMatchObject({ addedCount: 0, removedCount: 0 });
    expect(await stored()).toEqual([CHECKING, SAVINGS]);
  });

  it("do not bring back an account that the user deselected while a sync asked", async () => {
    const server = buildServer();
    const late = gate();
    server.plaid.onTheWay = (question) => question === 1 && late.opened;
    const sync = server.sync();
    await waitUntilAsked(server);

    server.plaid.accounts = ["checking"];
    expect(await server.reconcile()).toMatchObject({ removedCount: 1 });
    late.open();

    await sync;
    expect(await stored()).toEqual([CHECKING]);
  });

  it("run one after the other, also when the later one finds nothing to change at first", async () => {
    const server = buildServer();
    server.plaid.accounts = ["checking"];
    const late = gate();
    // The first one is about to remove the account.
    server.plaid.onTheWay = (question) => question === 2 && late.opened;
    const first = server.reconcile();
    await waitUntilAsked(server, 2);

    server.plaid.accounts = ["checking", "savings"];
    const second = server.reconcile();
    await waitUntilBlocked();
    late.open();

    expect(await first).toMatchObject({ removedCount: 1 });
    expect(await second).toMatchObject({ addedCount: 1, removedCount: 0 });
    expect(await stored()).toEqual([CHECKING, ["savings", null]]);
  });
});

it("an account that Plaid's notification removes meanwhile does not come back", async () => {
  const server = buildServer();
  server.plaid.accounts = ["checking", "savings", "card"];
  const accounts = new PlaidAccountPostgresModel();
  const savings = await accounts.getByAccountId(db, "savings");
  server.plaid.onTheWay = (question) =>
    question === 2 && accounts.deleteForItem(db, savings!.id, BANK);

  expect(await server.reconcile()).toMatchObject({ addedCount: 1 });
  expect(await stored()).toEqual([CARD, CHECKING]);
});

it("a bank is linked also when its first sync has stored the accounts meanwhile", async () => {
  const server = buildServer();
  server.plaid.accounts = ["brokerage", "loan"];
  const late = gate();
  server.plaid.onTheWay = (question) => question === 1 && late.opened;
  const link = server.link();
  await waitUntilAsked(server);
  const [bank] = await db
    .select()
    .from(plaidItems)
    .where(eq(plaidItems.itemId, "item-linked"));
  await server.sync(bank.id);
  late.open();

  expect(await link).toMatchObject({ id: bank.id, status: "active" });
  expect(await stored(bank.id)).toEqual([
    ["brokerage", null],
    ["loan", null],
  ]);
});

describe("an update that Plaid answers only once", () => {
  it.each<[string, (server: ReturnType<typeof buildServer>) => void]>([
    [
      "refuses",
      ({ plaid }) => {
        plaid.onTheWay = () => {
          throw new Error("timeout of 5000ms exceeded");
        };
      },
    ],
    [
      "names no account",
      ({ plaid }) => {
        plaid.accounts = [];
      },
    ],
  ])(
    "changes nothing, and fails, when Plaid then %s",
    async (_how, goesWrong) => {
      const server = buildServer();
      server.plaid.accounts = ["checking", "card"];
      server.plaid.onTheWay = () => goesWrong(server);

      await expect(server.reconcile()).rejects.toBeInstanceOf(
        BadUserInputError,
      );

      expect(server.plaid.asked).toBe(2);
      expect(await stored()).toEqual([CHECKING, SAVINGS]);
    },
  );
});

it("an account that another bank holds does not stop the others", async () => {
  await addBank("other");
  await addAccount("card", "other");
  const server = buildServer();
  server.plaid.accounts = ["checking", "card", "brokerage"];

  expect(await server.reconcile()).toMatchObject({
    addedCount: 1,
    removedCount: 1,
  });

  expect(await stored()).toEqual([["brokerage", null], CHECKING]);
  expect(await stored("other")).toEqual([["card", "charge-card"]]);
});

/** What Reconnect and Manage accounts tell the user (w31-routine/776). */
describe("the accounts that the user left out", () => {
  const transactions = new PlaidTransactionPostgresModel();
  const wait = (plaidAccountId: string, transactionId: string) =>
    transactions.create(db, {
      plaidAccountId,
      transactionId,
      date: new Date("2026-12-31"),
      amount: "3",
      name: "Example Cafe",
      isPending: false,
    });
  const idOf = async (accountId: string) =>
    (await new PlaidAccountPostgresModel().getByAccountId(db, accountId))!.id;

  it("are named in the answer, each with how many transactions waited for review", async () => {
    const savings = await idOf("savings");
    await wait(savings, "second");
    const { id: booked } = await wait(savings, "booked");
    await transactions.markAsSyncedForAccounts(db, [booked], [savings], "hash");
    await db
      .update(plaidAccounts)
      .set({ ledgerAccount: "Assets:Savings", mask: "5678" })
      .where(eq(plaidAccounts.id, savings));
    await new PlaidAccountPostgresModel().create(db, {
      plaidItemId: BANK,
      accountId: "card",
      accountName: "Card",
      accountType: "credit",
    });
    const server = buildServer();
    server.plaid.accounts = ["checking"];

    expect(await server.reconcile()).toEqual({
      success: true,
      addedCount: 0,
      removedCount: 2,
      removedAccounts: [
        {
          accountId: "savings",
          accountName: "savings",
          mask: "5678",
          ledgerAccount: "Assets:Savings",
          waitingTransactions: 2,
        },
        { accountId: "card", accountName: "Card", waitingTransactions: 0 },
      ],
    });
    expect(await stored()).toEqual([CHECKING]);
  });

  it("are counted with what a sync stages while Plaid is asked again", async () => {
    const savings = await idOf("savings");
    const server = buildServer();
    server.plaid.accounts = ["checking"];
    server.plaid.onTheWay = (question) =>
      question === 2 && wait(savings, "late");

    expect(await server.reconcile()).toMatchObject({
      removedAccounts: [{ accountId: "savings", waitingTransactions: 2 }],
    });
  });

  // Plaid recommends to delete the data of such an account, so there is none to
  // bring back.
  it("start anew when the user takes them back", async () => {
    await db.update(plaidAccounts).set({ ledgerAccount: "Assets:Bank" });
    const server = buildServer();
    server.plaid.accounts = ["checking"];
    await server.reconcile();

    server.plaid.accounts = ["checking", "savings"];

    expect(await server.reconcile()).toEqual({
      success: true,
      addedCount: 1,
      removedCount: 0,
    });
    expect(await stored()).toEqual([CHECKING, ["savings", null]]);
    const [checking, savings] = await db
      .select({ ledgerAccount: plaidAccounts.ledgerAccount })
      .from(plaidAccounts)
      .orderBy(asc(plaidAccounts.accountId));
    expect(checking.ledgerAccount).toBe("Assets:Bank");
    expect(savings.ledgerAccount).toBeNull();
  });
});

async function waitUntil(reached: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 500; i += 1) {
    if (await reached()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("It did not happen within 5 seconds");
}

const waitUntilAsked = (server: ReturnType<typeof buildServer>, times = 1) =>
  waitUntil(() => server.plaid.asked >= times);

/** Until a session waits for a lock that another one holds. */
const waitUntilBlocked = () =>
  waitUntil(async () => {
    const { rows } = await db.execute(
      sql`select 1 from pg_stat_activity where wait_event_type = 'Lock'`,
    );
    return rows.length > 0;
  });
