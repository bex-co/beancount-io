import "reflect-metadata";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { graphql } from "graphql";
import { Pool } from "pg";
import { buildSchema } from "type-graphql";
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
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { PlaidQueryResolver } from "@/features/plaid/api/resolvers/plaid-resolver.query";
import type { PlaidTransactionsSyncResult } from "@/features/plaid/types";
import { buildServiceLayer, type AppLayers } from "@/foundation/composition";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { Identity } from "@/server/api/identity";
import { formatError } from "@/server/graphql/format-error";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import {
  LEDGER_NOT_CHECKED_HINT,
  MAY_BE_IMPORTED_HINT,
} from "@/shared/errors/lookup-hints";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/779. After a Disconnect and a new Connect, Plaid sends the history
 * again under new ids. The import compared ids only, so it booked every row a second
 * time. The three surfaces, the services and PostgreSQL are the shipped ones; Plaid,
 * the ledger and the authorization decision are not.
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

const LEDGER = "alice/main";
const LEDGER_ANSWER = {
  data: { success: true, data: { id: 42, full_name: LEDGER } },
};
const me: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};
const CHECKING = "Assets:Bank:Checking";

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: DbExecutor;
let query: PlaidQueryResolver;
let mutation: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, {
    migrationsFolder: join(process.cwd(), "src/drizzle/migrations"),
  });
  await db.insert(users).values({
    id: me.userId,
    email: "fixture@example.com",
    ledger_username: "fixture",
    ledger_password: "fixture",
  });
  schema = await buildSchema({
    resolvers: [PlaidQueryResolver, PlaidMutationResolver],
    container: {
      get: (ctor) => (ctor === PlaidQueryResolver ? query : mutation),
    },
    validate: true,
  });
}, 120_000);

afterAll(async () => {
  await closePool(pool);
  await container?.stop();
}, 60_000);

type Charge = PlaidTransactionsSyncResult["added"][number];
type Update = {
  added?: Partial<Charge>[];
  modified?: Partial<Charge>[];
  removed?: string[];
};
interface Entry {
  date: string;
  payee?: string;
  narration?: string;
  meta?: Record<string, string>;
  postings: { account: string; units: { number: string; currency: string } }[];
}
interface Row {
  transactionId: string;
  targetAccount?: string;
  sourceAccount?: string | null;
  allowDuplicate?: boolean | null;
}
interface Refusal {
  code: string;
  message: string;
  hint?: string;
  possibleDuplicates?: unknown;
}

/** An entry that the user has written, or another import. */
const entry = (
  date: string,
  amount: string,
  {
    account = CHECKING,
    payee = "",
    ...over
  }: Partial<Entry> & {
    account?: string;
  } = {},
): Entry => ({
  date,
  payee,
  postings: [
    { account, units: { number: amount, currency: "USD" } },
    { account: "Expenses:Food", units: { number: "0", currency: "USD" } },
  ],
  ...over,
});

async function fixture() {
  /** What the ledger holds, and whether it says so: to a query, and in its journal. */
  const entries: Entry[] = [];
  const ledger = {
    answers: true as boolean | "ids" | "postings",
    lists: false,
  };
  /** The bank as Plaid has it at present. A connection gives the accounts new ids. */
  const plaid = { connection: 0, update: {} as Update };

  const queryShellPost = async (
    _owner: string,
    _repo: string,
    { query: bql }: { query: string },
  ) => {
    const named = [...bql.matchAll(/'([^']+)'/g)].map(([, name]) => name);
    const [from, to] = bql.match(/\d{4}-\d\d-\d\d/g) ?? [];
    if (![true, from ? "postings" : "ids"].includes(ledger.answers))
      throw new Error("the ledger did not answer");
    const rows = from
      ? entries.flatMap(({ date, payee, narration, meta, postings }, id) =>
          postings
            .filter(
              ({ account }) =>
                named.includes(account) && date >= from && date <= to,
            )
            .map(({ account, units }) => [
              id,
              date,
              payee || null,
              narration ?? "",
              account,
              units.number,
              units.currency,
              meta?.["import-id"] ?? null,
              meta?.["import-id-2"] ?? null,
            ]),
        )
      : entries.flatMap(({ meta }) =>
          named.includes(meta?.["import-id"] ?? "-")
            ? [[meta!["import-id"]]]
            : [],
        );
    return { data: { success: true, data: { result: { types: [], rows } } } };
  };
  /** The journal as the ledger service filters it: newest first, in pages. */
  const getJournal = async (
    _owner: string,
    _repo: string,
    page: Record<"limit" | "offset", number> &
      Partial<Record<"account" | "time" | "filter", string>>,
  ) => {
    if (!ledger.lists) throw new Error("the ledger did not list its entries");
    const [from, to] = page.time?.split(" - ") ?? [];
    const under = (account: string) =>
      `${account}:`.startsWith(`${page.account}:`);
    const found = entries
      .map((item, id) => ({
        meta: null,
        ...item,
        payee: item.payee || null,
        entry_hash: `hash-${id}`,
      }))
      .filter(
        ({ date, meta, postings }) =>
          (!from || (date >= from && date <= to)) &&
          (!page.account || postings.some(({ account }) => under(account))) &&
          (page.filter !== 'import-id:"^plaid:"' ||
            meta?.["import-id"]?.startsWith("plaid:")),
      )
      .reverse();
    const items = found.slice(page.offset, page.offset + page.limit);
    return { data: { success: true, data: { items, total: found.length } } };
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
        exchangePublicToken: async () => {
          plaid.connection += 1;
          return {
            accessToken: `token-${plaid.connection}`,
            itemId: `item-${plaid.connection}`,
          };
        },
        getItem: async () => ({ institutionId: "ins-bank", error: null }),
        getInstitution: async () => ({ name: "Example Bank" }),
        itemRemove: async () => undefined,
        removeItem: async () => undefined,
        getAccounts: async () =>
          ["checking", "savings"].map((name) => ({
            accountId: `${name}-${plaid.connection}`,
            name,
            type: "depository",
            subtype: name,
            mask: name === "checking" ? "1234" : "5678",
            currency: "USD",
          })),
        transactionsSync: async () => {
          const { added = [], modified = [], removed = [] } = plaid.update;
          const whole = (one: Partial<Charge>) => ({
            amount: 40,
            date: "2026-12-20",
            name: "TST* SUSHI PLACE",
            merchantName: "Sushi Place",
            category: null,
            isPending: false,
            pendingTransactionId: null,
            ...one,
            accountId: `${one.accountId ?? "checking"}-${plaid.connection}`,
          });
          return {
            added: added.map(whole),
            modified: modified.map(whole),
            removed: removed.map((transactionId) => ({ transactionId })),
            nextCursor: "after",
            hasMore: false,
          };
        },
      },
      favaClientFactory: {
        getAdminClient: () => ({
          ledgers: { getLedger: async () => LEDGER_ANSWER },
          admin: { getLedgerByRepoId: async () => LEDGER_ANSWER },
        }),
        getPublicApiClient: async () => ({
          reports: {
            getLedgerBcioOptions: async () => ({
              data: { success: true, data: {} },
            }),
          },
          ledgers: {
            getLedgerFile: async () => ({ data: { success: true, data: {} } }),
          },
          shell: { queryShellPost },
          journal: { getJournal },
          entries: {
            addBulkEntries: async (
              _owner: string,
              _repo: string,
              body: { entries: { item: Entry }[]; dryRun?: boolean },
            ) => {
              if (!body.dryRun)
                entries.push(...body.entries.map(({ item }) => item));
              return {
                data: {
                  success: true,
                  data: { entry_hashes: body.entries.map(() => "hash") },
                },
              };
            },
          },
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
  query = new PlaidQueryResolver(plaidItem);
  mutation = new PlaidMutationResolver(plaidItem, plaidSync);

  const services = {
    plaidItem,
    plaidSync,
    ledgerData: { getErrors: async () => [] },
  };
  const surfaceConfig = { api: { scopeEnforcement: "enforce" } } as never;
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    surfaceConfig,
  );
  rest.setIdentity(me);
  const mcpServer = assembleMcpRegistry(
    { identity: me, services } as unknown as McpRequestContext,
    surfaceConfig,
  );
  const client = new Client({ name: "connected-anew", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), mcpServer.connect(b)]);

  const whole = (rows: Row[]) =>
    rows.map((row) => ({ targetAccount: "Expenses:Food", ...row }));
  /** One import on each surface: "ok", or the refusal that it answers. */
  const importOn = {
    mcp: async (rows: Row[], dryRun = false): Promise<Refusal | "ok"> => {
      const tool = await client.callTool({
        name: "importStagedBankTransactions",
        arguments: {
          ledger: LEDGER,
          transactions: whole(rows),
          dry_run: dryRun,
        },
      });
      return tool.isError
        ? (tool.structuredContent as { error: Refusal }).error
        : "ok";
    },
    rest: async (rows: Row[], dryRun = false): Promise<Refusal | "ok"> => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/${LEDGER}/bank-transactions/submit?dry_run=${dryRun}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ transactions: whole(rows) }),
        },
      );
      if (response.status === 200) return "ok";
      const { error } = (await response.json()) as {
        error: { code: string; message: string; metadata?: object };
      };
      return { ...error, ...error.metadata };
    },
    gql: async (rows: Row[], dryRun = false): Promise<Refusal | "ok"> => {
      const { errors } = await graphql({
        schema,
        source: `mutation($rows: [PlaidTransactionSubmitInput!]!, $dryRun: Boolean) {
          submitPlaidTransactionsToLedger(ledgerId: "${LEDGER}", transactions: $rows, dryRun: $dryRun) { success }
        }`,
        variableValues: { rows: whole(rows), dryRun },
        contextValue: { identity: me, getCurrentIdentity: () => me },
      });
      if (!errors) return "ok";
      const { message, extensions } = formatError(
        errors[0].toJSON(),
        errors[0],
      );
      return { message, ...extensions } as Refusal;
    },
  };

  let bank = "";
  const sync = async (update: Update) => {
    plaid.update = update;
    return plaidSync.syncItemTransactions(me, bank, "manual", LEDGER);
  };
  /** Connects the bank and maps both accounts, as the user does. */
  const connect = async (update: Update = {}) => {
    plaid.update = {};
    ({ id: bank } = await plaidItem.exchangePublicToken(me, LEDGER, "public"));
    for (const [name, ledgerAccount] of [
      ["checking", CHECKING],
      ["savings", "Assets:Bank:Savings"],
    ])
      await db
        .update(plaidAccounts)
        .set({ ledgerAccount })
        .where(eq(plaidAccounts.accountId, `${name}-${plaid.connection}`));
    await sync(update);
  };
  return {
    entries,
    ledger,
    importOn,
    sync,
    connect,
    /** Disconnects the bank and connects it again. */
    connectAnew: async (update: Update) => {
      await plaidItem.unlinkItem(me, bank, LEDGER);
      await connect(update);
    },
    /** Plaid gives the accounts other ids, with no new connection (w31-routine/777). */
    renewAccounts: async () => {
      plaid.connection += 1;
      await sync({});
    },
    discard: (ids: string[]) => plaidSync.deleteTransactions(me, LEDGER, ids),
    close: async () => {
      await client.close();
      await mcpServer.close();
      await rest.close();
    },
  };
}

const SURFACES = ["mcp", "rest", "gql"] as const;
const rowsOf = (ids: string[], over: Partial<Row> = {}): Row[] =>
  ids.map((transactionId) => ({ transactionId, ...over }));
const anyway = (ids: string[]) => rowsOf(ids, { allowDuplicate: true });
const namedIn = (answer: Refusal | "ok") =>
  answer === "ok"
    ? []
    : ((answer.possibleDuplicates ?? []) as { transactionId: string }[]).map(
        ({ transactionId }) => transactionId,
      );

let f: Awaited<ReturnType<typeof fixture>>;
const booked = () => f.entries.map(({ meta }) => meta?.["import-id"] ?? null);
beforeEach(async () => {
  await db.execute(sql`truncate ${plaidItems} cascade`);
  f = await fixture();
});
afterEach(async () => {
  await f.close();
  jest.restoreAllMocks();
});

describe("a bank that was disconnected and connected anew", () => {
  beforeEach(async () => {
    await f.connect({
      added: [
        { transactionId: "old-sushi" },
        {
          transactionId: "old-rent",
          amount: 900,
          name: "RENT",
          date: "2026-12-01",
          merchantName: null,
        },
      ],
    });
    expect(await f.importOn.mcp(rowsOf(["old-sushi", "old-rent"]))).toBe("ok");
    await f.connectAnew({
      added: [
        { transactionId: "new-sushi" },
        {
          transactionId: "new-rent",
          amount: 900,
          name: "RENT",
          date: "2026-12-01",
          merchantName: null,
        },
        {
          transactionId: "fresh",
          amount: 7,
          name: "BAKERY",
          date: "2026-12-29",
        },
      ],
    });
  });
  const ALL = ["new-sushi", "fresh", "new-rent"];

  it.each(SURFACES)(
    "asks on %s about each row that the ledger has, in the preview too, and books nothing",
    async (surface) => {
      for (const dryRun of [true, false])
        expect(await f.importOn[surface](rowsOf(ALL), dryRun)).toMatchObject({
          code: "BAD_USER_INPUT",
          // A dashboard from before this recognizes these words
          // (bank-write-refusal.ts), and says to compare the two.
          message:
            'Transactions "new-sushi", "new-rent" may be the same as ones that the bank sent under other ids, or that were entered by other means, which are in the ledger; compare each pair, and delete the staged rows that are the same',
          hint: MAY_BE_IMPORTED_HINT,
          possibleDuplicates: [
            {
              transactionId: "new-sushi",
              importId: "plaid:old-sushi",
              date: "2026-12-20",
              payee: "Sushi Place",
              narration: "TST* SUSHI PLACE",
            },
            {
              transactionId: "new-rent",
              importId: "plaid:old-rent",
              date: "2026-12-01",
              payee: null,
              narration: "RENT",
            },
          ],
        });
      expect(booked()).toEqual(["plaid:old-sushi", "plaid:old-rent"]);

      // The rest goes through without them.
      expect(await f.importOn[surface](rowsOf(["fresh"]))).toBe("ok");
      await f.discard(["new-sushi", "new-rent"]);
      expect(booked()).toEqual([
        "plaid:old-sushi",
        "plaid:old-rent",
        "plaid:fresh",
      ]);
    },
  );

  it.each(SURFACES)(
    "imports them all the same on %s once the user has said so",
    async (surface) => {
      expect(await f.importOn[surface](anyway(ALL), true)).toBe("ok");
      expect(
        await f.importOn[surface]([
          ...anyway(["new-sushi", "new-rent"]),
          ...rowsOf(["fresh"], { allowDuplicate: false }),
        ]),
      ).toBe("ok");
      expect(booked().slice(2)).toEqual([
        "plaid:new-sushi",
        "plaid:new-rent",
        "plaid:fresh",
      ]);
    },
  );

  it("takes an answer for one row, and asks about the other", async () => {
    const answer = await f.importOn.rest([
      ...anyway(["new-sushi"]),
      ...rowsOf(["new-rent", "fresh"]),
    ]);
    expect(answer).toMatchObject({
      message: expect.stringMatching(
        /^Transaction new-rent may be the same as one that the bank sent under another id/,
      ),
    });
    expect(namedIn(answer)).toEqual(["new-rent"]);
  });

  it("takes MCP's other spelling, and refuses two that differ", async () => {
    const spelled = (over: object) =>
      f.importOn.mcp([{ transactionId: "new-sushi", ...over }]);
    expect(
      await spelled({ allow_duplicate: true, allowDuplicate: false }),
    ).toMatchObject({ code: "BAD_USER_INPUT", hint: expect.any(String) });
    expect(f.entries).toHaveLength(2);
    expect(await spelled({ allow_duplicate: true })).toBe("ok");
  });

  it("takes an answer on GraphQL beside a null source account, and null for none", async () => {
    const row = { transactionId: "new-sushi", sourceAccount: null };
    expect(
      namedIn(await f.importOn.gql([{ ...row, allowDuplicate: null }])),
    ).toEqual(["new-sushi"]);
    expect(await f.importOn.gql([{ ...row, allowDuplicate: true }])).toBe("ok");
  });

  it("still refuses a row under its own id, whatever the answer", async () => {
    expect(await f.importOn.rest(anyway(["new-sushi"]))).toBe("ok");
    await db.update(plaidTransactions).set({ syncedToLedger: false });
    const answer = await f.importOn.rest(anyway(["new-sushi"]));
    expect(answer).toMatchObject({
      message: expect.stringMatching(
        /^Transaction new-sushi is already in the/,
      ),
    });
    expect(namedIn(answer)).toEqual([]);
  });

  // w31-routine/781. Until then it was imported, and nothing said so.
  it.each(SURFACES)(
    "asks on %s about each row while the ledger cannot be checked, and takes the same answer",
    async (surface) => {
      f.ledger.answers = false;
      for (const dryRun of [true, false])
        expect(await f.importOn[surface](rowsOf(ALL), dryRun)).toMatchObject({
          code: "BAD_USER_INPUT",
          // In the words that an older dashboard recognizes, as above.
          message:
            'Transactions "new-sushi", "fresh", "new-rent" may be the same as ones that the bank sent under other ids, or that were entered by other means: the ledger could not be checked for them, so look for each there, and delete the staged rows that you find',
          hint: LEDGER_NOT_CHECKED_HINT,
          possibleDuplicates: [
            ["new-sushi", "2026-12-20"],
            ["fresh", "2026-12-29"],
            ["new-rent", "2026-12-01"],
          ].map(([transactionId, date]) => ({
            transactionId,
            importId: null,
            date,
            payee: null,
            narration: null,
            reason: "NOT_CHECKED",
          })),
        });
      expect(f.entries).toHaveLength(2);

      expect(await f.importOn[surface](anyway(ALL))).toBe("ok");
      expect(f.entries).toHaveLength(5);
    },
  );

  it.each(SURFACES)(
    "checks on %s with the journal of a ledger that no query can read",
    async (surface) => {
      Object.assign(f.ledger, { answers: false, lists: true });
      for (const dryRun of [true, false])
        expect(await f.importOn[surface](rowsOf(ALL), dryRun)).toMatchObject({
          code: "BAD_USER_INPUT",
          hint: MAY_BE_IMPORTED_HINT,
          possibleDuplicates: [
            {
              transactionId: "new-sushi",
              importId: "plaid:old-sushi",
              date: "2026-12-20",
              payee: "Sushi Place",
              narration: "TST* SUSHI PLACE",
            },
            { transactionId: "new-rent", importId: "plaid:old-rent" },
          ],
        });
      expect(f.entries).toHaveLength(2);

      // Nobody is asked about a row that the ledger does not have.
      expect(await f.importOn[surface](rowsOf(["fresh"]))).toBe("ok");
      // Nor is one booked twice whose id the ledger has, whatever the answer.
      await db.update(plaidTransactions).set({ syncedToLedger: false });
      expect(await f.importOn[surface](anyway(["fresh"]))).toMatchObject({
        message: expect.stringMatching(/^Transaction fresh is already in the/),
      });
      expect(f.entries).toHaveLength(3);
    },
  );

  it.each([
    ["the import ids", "postings", ["old-sushi", null, "old-rent"]],
    ["the postings", "ids", [null, null, null]],
  ] as const)(
    "asks about each row once while only %s cannot be read",
    async (_what, answers, found) => {
      f.ledger.answers = answers;
      const answer = await f.importOn.rest(rowsOf(ALL));
      const { possibleDuplicates } = answer as Refusal;
      expect(
        new Map(
          (possibleDuplicates as Record<string, string | null>[]).map(
            ({ transactionId, importId }) => [transactionId, importId],
          ),
        ),
      ).toEqual(
        new Map(ALL.map((id, i) => [id, found[i] && `plaid:${found[i]}`])),
      );
      expect(possibleDuplicates).toHaveLength(3);
      expect(f.entries).toHaveLength(2);
    },
  );

  it("asks nothing about a row whose own id is found while the postings cannot be read", async () => {
    expect(await f.importOn.rest(rowsOf(["fresh"]))).toBe("ok");
    await db.update(plaidTransactions).set({ syncedToLedger: false });
    f.ledger.answers = "ids";
    const answer = await f.importOn.rest(rowsOf(["fresh", "new-sushi"]));
    expect(answer).toMatchObject({
      message: expect.stringMatching(/^Transaction fresh is already in the/),
    });
    expect(namedIn(answer)).toEqual(["new-sushi"]);
  });

  it("names a row that is booked beside those that could not be checked", async () => {
    expect(await f.importOn.rest(rowsOf(["fresh"]))).toBe("ok");
    // No answer imports this one before the ledger does (w31-routine/675).
    await f.sync({
      added: [{ transactionId: "posted", pendingTransactionId: "pend" }],
    });
    f.ledger.answers = false;
    const answer = await f.importOn.rest(
      rowsOf(["fresh", "new-sushi", "posted"]),
    );
    expect(answer).toMatchObject({
      message: expect.stringMatching(
        /^Transaction fresh already synced to ledger\. Transaction new-sushi may be the same as one that the bank sent under another id\b/,
      ),
    });
    expect(namedIn(answer)).toEqual(["new-sushi"]);
  });

  it("goes by the source account that the row is booked on", async () => {
    const elsewhere = { sourceAccount: "Assets:Cash" };
    expect(await f.importOn.mcp(rowsOf(["new-sushi"], elsewhere), true)).toBe(
      "ok",
    );
    f.entries.push(entry("2026-12-19", "-40", { account: "Assets:Cash" }));
    expect(
      namedIn(await f.importOn.mcp(rowsOf(["new-sushi"], elsewhere), true)),
    ).toEqual(["new-sushi"]);
  });

  it("is quiet about what the new connection has sent and the user imported", async () => {
    await f.discard(["new-sushi", "new-rent"]);
    expect(await f.importOn.mcp(rowsOf(["fresh"]))).toBe("ok");
    await f.sync({
      added: [
        {
          transactionId: "second",
          amount: 7,
          name: "BAKERY",
          date: "2026-12-29",
        },
        {
          transactionId: "third",
          amount: 7,
          name: "BAKERY",
          date: "2026-12-30",
        },
      ],
    });
    expect(await f.importOn.mcp(rowsOf(["second", "third"]))).toBe("ok");
  });
});

describe("two charges of one amount and day", () => {
  it("are asked about once when one of them is in the ledger, and both can be imported", async () => {
    f.entries.push(entry("2026-12-20", "-40.00", { payee: "Dinner" }));
    await f.connect({
      added: [{ transactionId: "one" }, { transactionId: "two" }],
    });
    const [named, ...more] = namedIn(
      await f.importOn.mcp(rowsOf(["one", "two"])),
    );
    expect(more).toEqual([]);
    const other = named === "one" ? "two" : "one";

    expect(await f.importOn.mcp([...rowsOf([other]), ...anyway([named])])).toBe(
      "ok",
    );
    expect(f.entries).toHaveLength(3);
  });

  it("names the one whose words the entry has", async () => {
    f.entries.push(entry("2026-12-20", "-40.00", { payee: "Corner Bakery" }));
    await f.connect({
      added: [
        { transactionId: "sushi" },
        { transactionId: "bakery", name: "BAKERY 12", merchantName: null },
      ],
    });
    expect(namedIn(await f.importOn.mcp(rowsOf(["sushi", "bakery"])))).toEqual([
      "bakery",
    ]);
  });
});

describe("an entry that looks like a staged row", () => {
  const ROW = rowsOf(["row"]);
  beforeEach(() => f.connect({ added: [{ transactionId: "row" }] }));
  const asked = async () => namedIn(await f.importOn.rest(ROW, true));

  it.each([
    ["three days before", entry("2026-12-17", "-40.00")],
    [
      "three days after, its amount spelled otherwise",
      entry("2026-12-23", "-40"),
    ],
    [
      "from a statement",
      entry("2026-12-20", "-40.00", { meta: { "import-id": "csv:sha256:1f" } }),
    ],
  ])("is asked about: %s", async (_what, there) => {
    f.entries.push(there);
    expect(await asked()).toEqual(["row"]);
  });

  it.each([
    ["four days before", entry("2026-12-16", "-40.00")],
    ["money in", entry("2026-12-20", "40.00")],
    ["another amount", entry("2026-12-20", "-40.01")],
    [
      "another account",
      entry("2026-12-20", "-40.00", { account: "Assets:Cash" }),
    ],
    [
      "another currency",
      {
        date: "2026-12-20",
        postings: [
          { account: CHECKING, units: { number: "-40.00", currency: "EUR" } },
        ],
      },
    ],
  ])("is none: %s", async (_what, there) => {
    f.entries.push(there);
    expect(await asked()).toEqual([]);
  });

  it("belongs to the row of its own day, sent or not", async () => {
    f.entries.push(entry("2026-12-21", "-40.00"));
    expect(await asked()).toEqual(["row"]);
    await f.sync({ added: [{ transactionId: "its-own", date: "2026-12-21" }] });
    expect(await asked()).toEqual([]);
    expect(namedIn(await f.importOn.rest(rowsOf(["its-own"]), true))).toEqual([
      "its-own",
    ]);
  });

  it("is the other side of a transfer that was imported from another account", async () => {
    await f.sync({
      added: [
        { transactionId: "out", amount: 500, name: "TRANSFER TO SAVINGS" },
      ],
    });
    expect(
      await f.importOn.mcp(
        rowsOf(["out"], { targetAccount: "Assets:Bank:Savings" }),
      ),
    ).toBe("ok");
    await f.sync({
      added: [
        {
          transactionId: "in",
          accountId: "savings",
          amount: -500,
          name: "FROM CHECKING",
          date: "2026-12-21",
        },
      ],
    });
    expect(namedIn(await f.importOn.mcp(rowsOf(["in"])))).toEqual(["in"]);
  });

  it("is the one that the bank has taken back and sends again under a new id", async () => {
    expect(await f.importOn.mcp(ROW)).toBe("ok");
    await f.sync({
      removed: ["row"],
      added: [{ transactionId: "row2", name: "SUSHI PLACE 0412" }],
    });
    expect(namedIn(await f.importOn.mcp(rowsOf(["row2"])))).toEqual(["row2"]);
  });

  it("belongs to a row beyond the days that it is compared on", async () => {
    f.entries.push(entry("2026-12-23", "-40.00"));
    expect(await asked()).toEqual(["row"]);
    await f.sync({ added: [{ transactionId: "its-own", date: "2026-12-24" }] });
    expect(await asked()).toEqual([]);
  });

  it("is none when it is the row's twin under the account's earlier id", async () => {
    expect(await f.importOn.mcp(ROW)).toBe("ok");
    await f.renewAccounts();
    // Booked already, so that nobody is asked, and it is not staged.
    await f.sync({ removed: ["row"], added: [{ transactionId: "again" }] });
    await f.sync({ added: [{ transactionId: "second" }] });
    expect(await f.importOn.mcp(rowsOf(["second"]))).toBe("ok");
  });

  it("is asked about when the bank takes it back and sends it for another day", async () => {
    expect(await f.importOn.mcp(ROW)).toBe("ok");
    await f.renewAccounts();
    await f.sync({
      removed: ["row"],
      added: [{ transactionId: "moved", date: "2026-12-21" }],
    });
    expect(namedIn(await f.importOn.mcp(rowsOf(["moved"])))).toEqual(["moved"]);
  });

  it("is asked about once when the bank words it otherwise under that id", async () => {
    expect(await f.importOn.mcp(ROW)).toBe("ok");
    await f.renewAccounts();
    await f.sync({
      removed: ["row"],
      added: [{ transactionId: "again", name: "SUSHI PLACE 0412" }],
    });
    f.entries.push(entry("2026-12-21", "-40.00"));
    const answer = await f.importOn.mcp(rowsOf(["again"]));
    expect(answer).toMatchObject({
      message: expect.stringMatching(
        /^Transaction again may be [^.]*\(import-id plaid:row\)[^.]*$/,
      ),
    });
    expect(namedIn(answer)).toEqual(["again"]);
    f.ledger.answers = false;
    expect(await f.importOn.mcp(rowsOf(["again"]))).toMatchObject({
      code: "SERVICE_UNAVAILABLE",
    });
    expect(await f.importOn.mcp(anyway(["again"]))).toBe("ok");
  });

  // w31-routine/675, on a ledger that no query can read.
  it("is found by a posted row's pending id in the journal, and such a row waits for one of the two", async () => {
    await f.sync({
      added: [{ transactionId: "pend", date: "2026-12-21", isPending: true }],
    });
    expect(await f.importOn.mcp(rowsOf(["pend"]))).toBe("ok");
    const posted = { amount: 48, date: "2026-12-22" };
    await f.sync({
      removed: ["pend"],
      added: [
        { ...posted, transactionId: "post", pendingTransactionId: "pend" },
        { ...posted, transactionId: "free", pendingTransactionId: "never" },
      ],
    });
    f.ledger.answers = false;
    for (const rows of [rowsOf(["row", "post"]), anyway(["free"])])
      expect(await f.importOn.mcp(rows)).toMatchObject({
        code: "SERVICE_UNAVAILABLE",
      });
    f.ledger.lists = true;
    expect(await f.importOn.mcp(anyway(["post"]))).toMatchObject({
      message: expect.stringMatching(/^Transaction post is the posted version/),
    });
    expect(await f.importOn.mcp(rowsOf(["free"]))).toBe("ok");
  });

  it("is none when it is the pending version of another row", async () => {
    await f.sync({
      added: [{ transactionId: "pend", date: "2026-12-21", isPending: true }],
    });
    expect(await f.importOn.mcp(rowsOf(["pend"]))).toBe("ok");
    await f.sync({
      removed: ["pend"],
      added: [
        {
          transactionId: "post",
          amount: 48,
          date: "2026-12-22",
          pendingTransactionId: "pend",
        },
      ],
    });
    expect(await asked()).toEqual([]);
  });
});
