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
import { buildServiceLayer, type AppLayers } from "@/foundation/composition";
import { systemIdentity } from "@/server/api/identity";
import { BadUserInputError, ServiceUnavailableError } from "@/shared/errors";
import { MAY_BE_IMPORTED_HINT } from "@/shared/errors/lookup-hints";

/**
 * Plaid gives a bank account another `account_id` (w31-routine/777), against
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
const LEDGER_REPO_ID = 42;
const LEDGER = {
  data: { success: true, data: { id: LEDGER_REPO_ID, full_name: "o/l" } },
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

type Transaction = PlaidTransactionsSyncResult["added"][number];
type Update = { added?: Transaction[]; removed?: string[] };

const CHECKING: PlaidAccountInfo = {
  accountId: "old",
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
/** The same account, as Plaid names it after the change. */
const RENEWED = { ...CHECKING, accountId: "new" };

/** A bank whose server has synced it once, and what its ledger holds. */
async function linkedBank(
  accounts: PlaidAccountInfo[],
  ...transactions: Transaction[]
) {
  const plaid = { accounts, updates: [{ added: transactions }] as Update[] };
  const entries: Array<{ meta: Record<string, string> }> = [];
  const ledger = { answers: true };
  const publicClient = {
    reports: {
      getLedgerBcioOptions: async () => ({ data: { success: true, data: {} } }),
    },
    ledgers: {
      getLedgerFile: async () => ({ data: { success: true, data: {} } }),
    },
    shell: {
      queryShellPost: async (
        _o: string,
        _r: string,
        body: { query: string },
      ) => {
        if (!ledger.answers) throw new Error("the ledger did not answer");
        const rows = entries
          .map(({ meta }) => [meta["import-id"]])
          .filter(([id]) => body.query.includes(`'${id}'`));
        return { data: { success: true, data: { result: { rows } } } };
      },
    },
    entries: {
      addBulkEntries: async (
        _owner: string,
        _repo: string,
        body: { entries: Array<{ item: (typeof entries)[number] }> },
      ) => {
        entries.push(...body.entries.map(({ item }) => item));
        return { data: { success: true, data: { entry_hashes: [] } } };
      },
    },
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
      plaidClient: {
        getItem: async () => ({ institutionId: "ins-bank", error: null }),
        getAccounts: async () => plaid.accounts,
        transactionsSync: async () => {
          const { added = [], removed = [] } = plaid.updates[0] ?? {};
          return {
            added,
            modified: [],
            removed: removed.map((transactionId) => ({ transactionId })),
            nextCursor: "after",
            hasMore: false,
          };
        },
      },
      favaClientFactory: {
        getAdminClient: () => ({
          ledgers: { getLedger: async () => LEDGER },
          admin: { getLedgerByRepoId: async () => LEDGER },
        }),
        getPublicApiClient: async () => publicClient,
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

  const server = {
    plaid,
    entries,
    ledger,
    /** What follows the user's choice in Plaid's window. */
    reconnect: (dryRun = false) =>
      plaidItem.reconcileItemAccounts(me, BANK, "o/l", dryRun),
    /** One sync, which Plaid answers with this update. */
    sync: (update: Update = {}, dryRun = false) => {
      plaid.updates = [update];
      return plaidSync.syncItemTransactions(me, BANK, "manual", "o/l", dryRun);
    },
    submit: (
      transactionIds: string[],
      dryRun = false,
      allowDuplicate?: boolean,
    ) =>
      plaidSync.submitTransactionsToLedger(
        me,
        "o",
        "l",
        transactionIds.map((transactionId) => ({
          transactionId,
          targetAccount: "Expenses:Food",
          allowDuplicate,
        })),
        undefined,
        dryRun,
      ),
    discard: (transactionIds: string[]) =>
      plaidSync.deleteTransactions(me, "o/l", transactionIds),
    booked: () => entries.map(({ meta }) => meta["import-id"]),
  };
  await server.sync({ added: transactions });
  await db
    .update(plaidAccounts)
    .set({ ledgerAccount: "Assets:Everyday", currency: "CAD" });
  return server;
}

const charge = (
  transactionId: string,
  over: Partial<Transaction> = {},
): Transaction => ({
  transactionId,
  accountId: "old",
  amount: 12.5,
  date: "2026-12-30",
  name: "Example Grocer",
  merchantName: null,
  category: null,
  isPending: false,
  pendingTransactionId: null,
  ...over,
});
/** The same charge, as Plaid sends it under the account's new id. */
const again = (transactionId: string, over: Partial<Transaction> = {}) =>
  charge(transactionId, { accountId: "new", ...over });

const storedAccounts = () =>
  db
    .select({
      id: plaidAccounts.id,
      accountId: plaidAccounts.accountId,
      name: plaidAccounts.accountName,
      ledgerAccount: plaidAccounts.ledgerAccount,
      currency: plaidAccounts.currency,
    })
    .from(plaidAccounts)
    .where(eq(plaidAccounts.plaidItemId, BANK))
    .orderBy(asc(plaidAccounts.createdAt), asc(plaidAccounts.accountId));
/** What waits for review. */
const waiting = async () =>
  (
    await db
      .select({ id: plaidTransactions.transactionId })
      .from(plaidTransactions)
      .where(eq(plaidTransactions.syncedToLedger, false))
      .orderBy(asc(plaidTransactions.transactionId))
  ).map(({ id }) => id);

beforeEach(async () => {
  await db.execute(sql`truncate ${plaidItems} cascade`);
  await addBank(BANK);
});
afterEach(() => jest.restoreAllMocks());

describe("an account that Plaid gives a new id", () => {
  it("keeps its mapping, its currency and what waits for review after a Reconnect", async () => {
    const server = await linkedBank([CHECKING, SAVINGS], charge("t1"));
    const before = await storedAccounts();
    server.plaid.accounts = [RENEWED, SAVINGS];

    const answer = { success: true, addedCount: 0, removedCount: 0 };
    expect(await server.reconnect(true)).toEqual({
      ...answer,
      dryRun: true,
      wouldAdd: [],
      wouldDelete: [],
    });
    expect(await storedAccounts()).toEqual(before);
    expect(await server.reconnect()).toEqual(answer);

    expect(await storedAccounts()).toEqual(
      before.map((account) =>
        account.accountId === "old"
          ? {
              ...account,
              accountId: "new",
              ledgerAccount: "Assets:Everyday",
              currency: "CAD",
            }
          : account,
      ),
    );
    expect(await waiting()).toEqual(["t1"]);
  });

  it("keeps them when a sync is the first to see the new id, and takes what comes under it", async () => {
    const server = await linkedBank([CHECKING], charge("t1"));
    const [{ id }] = await storedAccounts();
    server.plaid.accounts = [RENEWED];
    const update = { added: [again("t2", { date: "2026-12-31" })] };

    expect(await server.sync(update, true)).toMatchObject({ wouldAdd: 1 });
    expect(await server.sync(update)).toMatchObject({ transactionsAdded: 1 });

    expect(await storedAccounts()).toMatchObject([
      { id, accountId: "new", ledgerAccount: "Assets:Everyday" },
    ]);
    expect(await waiting()).toEqual(["t1", "t2"]);
    expect(await server.reconnect()).toMatchObject({ removedCount: 0 });
  });

  it("is known by Plaid's persistent id, also under another name and mask", async () => {
    // Linked before the id was stored, as every account was at first.
    const server = await linkedBank([CHECKING], charge("t1"));
    const [{ id }] = await storedAccounts();
    server.plaid.accounts = [{ ...CHECKING, persistentAccountId: "p1" }];
    await server.sync();
    server.plaid.accounts = [
      { ...RENEWED, name: "Daily", mask: "99", persistentAccountId: "p1" },
      // Looks like the stored one, and is another.
      { ...CHECKING, accountId: "other", persistentAccountId: "p2" },
    ];

    expect(await server.reconnect()).toMatchObject({
      addedCount: 1,
      removedCount: 0,
    });

    expect(await storedAccounts()).toMatchObject([
      { id, accountId: "new", name: "Daily", ledgerAccount: "Assets:Everyday" },
      { accountId: "other", ledgerAccount: null },
    ]);
  });

  const TWIN = { ...CHECKING, accountId: "twin" };
  it.each<[string, PlaidAccountInfo[], PlaidAccountInfo[]]>([
    [
      "another stored account looks the same",
      [CHECKING, TWIN],
      [RENEWED, TWIN],
    ],
    ["two stored ones look the same", [CHECKING, TWIN], [RENEWED]],
    ["two new ones look the same", [CHECKING], [RENEWED, TWIN]],
    [
      "the persistent ids differ",
      [{ ...CHECKING, persistentAccountId: "p1" }],
      [{ ...RENEWED, persistentAccountId: "p2" }],
    ],
    [
      "the bank names no mask",
      [{ ...CHECKING, mask: null }],
      [{ ...RENEWED, mask: null }],
    ],
    ["the mask differs", [CHECKING], [{ ...RENEWED, mask: "4321" }]],
    ["the name differs", [CHECKING], [{ ...RENEWED, name: "Daily" }]],
    ["the type differs", [CHECKING], [{ ...RENEWED, type: "credit" }]],
    ["the subtype differs", [CHECKING], [{ ...RENEWED, subtype: "savings" }]],
  ])("is not matched when %s", async (_why, before, after) => {
    const server = await linkedBank(before, charge("t1"));
    server.plaid.accounts = after;

    // Nobody was asked, so a sync leaves the stored one in place.
    await server.sync();
    expect(await waiting()).toEqual(["t1"]);
    expect((await server.reconnect()).removedAccounts).toContainEqual(
      expect.objectContaining({ accountId: "old", waitingTransactions: 1 }),
    );

    const renewed = (await storedAccounts()).find((a) => a.accountId === "new");
    expect(renewed).toMatchObject({ ledgerAccount: null, currency: "USD" });
    expect(await waiting()).toEqual([]);
  });

  it("is another one while Plaid shares the stored one under its own id", async () => {
    const server = await linkedBank([CHECKING], charge("t1"));
    server.plaid.accounts = [{ ...CHECKING, name: "Daily" }, RENEWED];

    expect(await server.reconnect()).toMatchObject({
      addedCount: 1,
      removedCount: 0,
    });
    expect(await storedAccounts()).toMatchObject([
      { accountId: "old", ledgerAccount: "Assets:Everyday" },
      { accountId: "new", ledgerAccount: null },
    ]);
  });

  it("stays as it is when another bank holds the new id", async () => {
    const server = await linkedBank([CHECKING], charge("t1"));
    await addBank("elsewhere");
    await new PlaidAccountPostgresModel().create(db, {
      plaidItemId: "elsewhere",
      accountId: "new",
      accountName: "Other",
      accountType: "depository",
    });
    server.plaid.accounts = [RENEWED];

    expect(await server.reconnect()).toMatchObject({ removedCount: 0 });

    expect(await storedAccounts()).toMatchObject([{ accountId: "old" }]);
    expect(await waiting()).toEqual(["t1"]);
  });
});

describe("a transaction that comes again under the account's new id", () => {
  const LATER = { date: "2026-12-31" };

  /** `booked` is in the ledger, `waits` is not, and the account has a new id. */
  async function renewedBank() {
    const server = await linkedBank(
      [CHECKING],
      charge("booked"),
      charge("waits", LATER),
    );
    await server.submit(["booked"]);
    server.plaid.accounts = [RENEWED];
    await server.reconnect();
    return server;
  }

  const askedAbout = (transactionId: string, importId: string) => ({
    constructor: BadUserInputError,
    // The dashboard recognizes the refusal by these words (bank-write-refusal.ts).
    message: expect.stringMatching(
      new RegExp(
        `^Transaction ${transactionId} may be the same as one that the bank sent under another id.*\\(import-id ${importId}\\)`,
      ),
    ),
    metadata: expect.objectContaining({ hint: MAY_BE_IMPORTED_HINT }),
  });

  it("is neither staged nor booked twice when Plaid removes the earlier one", async () => {
    const server = await renewedBank();
    const update = {
      removed: ["booked", "waits"],
      added: [again("booked2"), again("waits2", LATER)],
    };

    expect(await server.sync(update, true)).toMatchObject({
      wouldAdd: 1,
      wouldRemove: 1,
    });
    expect(await server.sync(update)).toMatchObject({
      transactionsAdded: 1,
      transactionsRemoved: 1,
    });

    expect(await waiting()).toEqual(["waits2"]);
    await expect(server.submit(["booked2"])).rejects.toThrow("already synced");
    // It repeats nothing that is still there, so it does not wait for the ledger
    // (w5/941): the user can answer in its place (w31-routine/781).
    server.ledger.answers = false;
    await expect(server.submit(["waits2"])).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      metadata: {
        possibleDuplicates: [
          { transactionId: "waits2", reason: "NOT_CHECKED" },
        ],
      },
    });
    await server.submit(["waits2"], false, true);
    expect(server.booked()).toEqual(["plaid:booked", "plaid:waits2"]);
  });

  it("is known also when Plaid sends it in a later update than the removal", async () => {
    const server = await renewedBank();
    await server.sync({ removed: ["booked", "waits"] });
    expect(await waiting()).toEqual([]);

    await server.sync({ added: [again("booked2"), again("waits2", LATER)] });
    // A second purchase like it is one more than the ledger has.
    await server.sync({ added: [again("second")] });

    expect(await waiting()).toEqual(["second", "waits2"]);
    await server.submit(["second"]);
    expect(server.booked()).toEqual(["plaid:booked", "plaid:second"]);
  });

  it.each([
    ["Plaid does not remove the earlier one", {}, again("booked2")],
    [
      "the bank words it differently now",
      { removed: ["booked"] },
      again("booked2", { name: "EXAMPLE GROCER 0412" }),
    ],
  ])("is asked about when %s", async (_when, update, repeat) => {
    const server = await renewedBank();
    await server.sync({ ...update, added: [repeat, again("fresh", LATER)] });

    for (const dryRun of [true, false])
      await expect(server.submit(["booked2"], dryRun)).rejects.toMatchObject(
        askedAbout("booked2", "plaid:booked"),
      );
    server.ledger.answers = false;
    await expect(server.submit(["booked2"])).rejects.toBeInstanceOf(
      ServiceUnavailableError,
    );
    expect(server.booked()).toEqual(["plaid:booked"]);

    // The user has deleted the entry, so there is none to repeat.
    server.ledger.answers = true;
    server.entries.length = 0;
    await server.submit(["booked2"]);
    expect(server.booked()).toEqual(["plaid:booked2"]);
  });

  it("is asked about once for each that the ledger holds, the same name first", async () => {
    const server = await renewedBank();
    await server.sync({
      added: [
        again("bakery", { name: "Example Bakery" }),
        again("booked2"),
        again("booked3"),
      ],
    });

    await server.submit(["bakery", "booked3"]);
    await expect(server.submit(["booked2"])).rejects.toMatchObject(
      askedAbout("booked2", "plaid:booked"),
    );
  });

  it("is named with every other one that the ledger holds under its earlier id", async () => {
    const server = await renewedBank();
    await server.submit(["waits"]);
    await server.sync({ added: [again("booked2"), again("waits2", LATER)] });

    // In these words too (bank-write-refusal.ts).
    await expect(server.submit(["waits2", "booked2"])).rejects.toThrow(
      'Transactions "waits2", "booked2" may be the same as ones that the bank sent under other ids, which are in the ledger or in this import (import-ids, in this order: plaid:waits, plaid:booked)',
    );
  });

  it("is asked about when it has posted since, and for the one in the ledger", async () => {
    const pending = { isPending: true };
    const server = await linkedBank(
      [CHECKING],
      charge("waits"),
      charge("booked"),
      charge("pending", { ...LATER, ...pending }),
    );
    await server.submit(["booked", "pending"]);
    server.plaid.accounts = [RENEWED];
    await server.sync({
      removed: ["pending"],
      added: [again("booked2"), again("posted", LATER)],
    });

    await expect(server.submit(["booked2"])).rejects.toMatchObject(
      askedAbout("booked2", "plaid:booked"),
    );
    await expect(server.submit(["posted"])).rejects.toMatchObject(
      askedAbout("posted", "plaid:pending"),
    );
  });

  it("is booked once when both wait for review, whichever is sent first", async () => {
    const server = await renewedBank();
    await server.sync({ added: [again("waits2", LATER)] });
    expect(await waiting()).toEqual(["waits", "waits2"]);

    await expect(server.submit(["waits2", "waits"])).rejects.toMatchObject(
      askedAbout("waits", "plaid:waits2"),
    );
    await server.submit(["waits2"]);
    await expect(server.submit(["waits"])).rejects.toMatchObject(
      askedAbout("waits", "plaid:waits2"),
    );
    await server.discard(["waits"]);

    expect(await waiting()).toEqual([]);
    expect(server.booked()).toEqual(["plaid:booked", "plaid:waits2"]);
  });
});
