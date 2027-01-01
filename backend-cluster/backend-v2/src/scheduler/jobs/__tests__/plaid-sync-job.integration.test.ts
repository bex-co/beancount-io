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
import type { AppConfig } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import type { DbExecutor } from "@/drizzle/drizzle";
import { PlaidAccountPostgresModel } from "@/features/plaid/data/plaid-account-model";
import { PlaidItemPostgresModel } from "@/features/plaid/data/plaid-item-model";
import { plaidItems } from "@/features/plaid/data/plaid-item-model/schema";
import { PlaidSyncLogPostgresModel } from "@/features/plaid/data/plaid-sync-log-model";
import { PlaidTransactionPostgresModel } from "@/features/plaid/data/plaid-transaction-model";
import { plaidTransactions } from "@/features/plaid/data/plaid-transaction-model/schema";
import type { AppLayers } from "@/foundation/composition";
import { createPlaidSyncJob } from "../plaid-sync-job";

/**
 * The scheduled bank sync over more than one batch (w31-routine/751), against
 * PostgreSQL, where a sync's own writes move and remove the rows a later batch
 * is read from. The job, the sync and the models are the real ones; Plaid, the
 * ledger and the authorization decision are not.
 */

jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (token: string) => token,
}));

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const USER_ID = "user_fixture";
const LEDGER_REPO_ID = 42;
const LEDGER = {
  data: { success: true, data: { id: LEDGER_REPO_ID, full_name: "o/l" } },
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

beforeEach(async () => {
  await db.execute(sql`truncate ${plaidItems} cascade`);
});

const bank = (n: number) => `bank-${String(n).padStart(3, "0")}`;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => bank(from + i));

const link = (ids: string[], status: "active" | "requires_reauth" = "active") =>
  db.insert(plaidItems).values(
    ids.map((id) => ({
      id,
      userId: USER_ID,
      ledgerRepoId: LEDGER_REPO_ID,
      itemId: `item-${id}`,
      accessToken: id,
      institutionId: "ins_fixture",
      institutionName: "Example Bank",
      status,
    })),
  );

const loginRequired = () =>
  Object.assign(new Error("Request failed with status code 400"), {
    isAxiosError: true,
    response: {
      status: 400,
      data: { error_code: "ITEM_LOGIN_REQUIRED", error_message: "sign in" },
    },
  });

/**
 * The job over a Plaid whose banks each have one new transaction per sync.
 * `during` runs while Plaid answers for a bank, and can refuse for it.
 */
function buildJob(during: Record<string, () => unknown> = {}) {
  const synced: string[] = [];
  const plaidClient = {
    getAccounts: async (bankId: string) => [
      {
        accountId: `account-${bankId}`,
        name: "Checking",
        type: "depository",
        subtype: null,
        mask: null,
        currency: "USD",
      },
    ],
    transactionsSync: async (bankId: string, cursor = "0") => {
      synced.push(bankId);
      await during[bankId]?.();
      const nextCursor = String(Number(cursor) + 1);
      return {
        added: [
          {
            transactionId: `${bankId}-${nextCursor}`,
            accountId: `account-${bankId}`,
            amount: 12.5,
            date: "2026-12-30",
            name: "Example Grocer",
            merchantName: null,
            category: null,
            isPending: false,
            pendingTransactionId: null,
          },
        ],
        modified: [],
        removed: [],
        nextCursor,
        hasMore: false,
      };
    },
  };
  const { task } = createPlaidSyncJob(
    {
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
      services: {
        authorization: { authorizeOrThrow: async () => ({ allowed: true }) },
      },
    } as unknown as AppLayers,
    {} as AppConfig,
  );
  return { synced, task };
}

const stagedCount = () => db.$count(plaidTransactions);

describe("the scheduled bank sync", () => {
  it("syncs each active bank once, though every sync rewrites its row", async () => {
    await link(range(1, 120));
    await link([bank(121)], "requires_reauth");
    const { synced, task } = buildJob();

    await task();
    expect([...synced].sort()).toEqual(range(1, 120));
    expect(await stagedCount()).toBe(120);

    synced.length = 0;
    await task();
    expect([...synced].sort()).toEqual(range(1, 120));
    expect(await stagedCount()).toBe(240);
  }, 60_000);

  it("leaves no bank out when others fail, leave `active` or are linked meanwhile", async () => {
    await link(range(1, 120));
    const setStatus = (id: string, status: "active" | "requires_reauth") =>
      db.update(plaidItems).set({ status }).where(eq(plaidItems.id, id));
    const { synced, task } = buildJob({
      // Plaid refuses these, which takes them out of `active`.
      ...Object.fromEntries(
        range(11, 20).map((id) => [
          id,
          () => {
            throw loginRequired();
          },
        ]),
      ),
      // This one only fails, and stays active.
      [bank(30)]: () => {
        throw new Error("socket hang up");
      },
      // While these sync, a webhook takes a synced bank out, and a user links
      // banks on both sides of the run's place in the list.
      [bank(40)]: () => setStatus(bank(1), "requires_reauth"),
      [bank(45)]: () => link(["bank-000", "bank-999"]),
    });

    await task();

    const linkedMeanwhile = ["bank-000", "bank-999"];
    expect(synced.filter((id) => !linkedMeanwhile.includes(id)).sort()).toEqual(
      range(1, 120),
    );
    expect(new Set(synced).size).toBe(synced.length);

    synced.length = 0;
    await task();
    expect([...synced].sort()).toEqual([
      "bank-000",
      ...range(2, 10),
      ...range(21, 120),
      "bank-999",
    ]);
  }, 60_000);
});
