import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { PlaidTransactionsSyncResult } from "@/features/plaid/types";
import type {
  CreatePlaidTransactionInput,
  PlaidTransaction,
  UpdatePlaidTransactionInput,
} from "@/features/plaid/data/plaid-transaction-model/types";
import { PlaidItemService } from "@/features/plaid/service/plaid-item-service";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { PlaidQueryResolver } from "@/features/plaid/api/resolvers/plaid-resolver.query";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { PENDING_ALREADY_IMPORTED_HINT } from "@/shared/errors/lookup-hints";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/675. Plaid gives a charge that posts a new id, and maybe another
 * date and amount, and names the pending one in `pending_transaction_id`. The
 * import looked for the new id alone, so a charge imported while pending was
 * booked a second time when it posted. The syncs, the staging rows, the entries
 * and the ledger's answer about its import-ids are real or kept in memory here;
 * only Plaid's pages are written by hand.
 */
jest.mock("@/shared/lock", () => ({
  ...jest.requireActual("@/shared/lock"),
  lock: { acquire: (_key: string, run: () => unknown) => run() },
}));
jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: () => "access-token",
}));

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const LEDGER = "alice/main";
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};

type Charge = PlaidTransactionsSyncResult["added"][number];

const charge = (over: Partial<Charge> & { transactionId: string }): Charge => ({
  accountId: "plaid_checking",
  amount: 40,
  date: "2026-12-20",
  name: "TST* SUSHI PLACE",
  merchantName: "Sushi Place",
  category: null,
  isPending: false,
  pendingTransactionId: null,
  ...over,
});
const PENDING = charge({ transactionId: "pend1", isPending: true });
const POSTED = charge({
  transactionId: "post1",
  amount: 48,
  date: "2026-12-22",
  name: "SUSHI PLACE 0412",
  pendingTransactionId: "pend1",
});

interface Entry {
  date: string;
  flag: string;
  meta: Record<string, string>;
  postings: { units: { number: string } }[];
}

let query: PlaidQueryResolver;
let mutation: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [PlaidQueryResolver, PlaidMutationResolver],
    container: {
      get: (ctor) => (ctor === PlaidQueryResolver ? query : mutation),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

/** The staging table, as `PlaidTransactionPostgresModel` keeps it. */
function stagingTable() {
  let rows: PlaidTransaction[] = [];
  const now = new Date("2026-12-22T00:00:00Z");
  return {
    getByTransactionId: async (_db: unknown, id: string) =>
      rows.find((row) => row.transactionId === id) ?? null,
    getByTransactionIds: async (_db: unknown, ids: string[]) =>
      rows.filter((row) => ids.includes(row.transactionId)),
    getUnsyncedByAccountIds: async () =>
      rows.filter((row) => !row.syncedToLedger),
    create: async (_db: unknown, input: CreatePlaidTransactionInput) => {
      const row = {
        ...input,
        id: `ptxn_${input.transactionId}`,
        syncedToLedger: false,
        createdAt: now,
        updatedAt: now,
      };
      rows.push(row);
      return row;
    },
    updateForAccount: async (
      _db: unknown,
      id: string,
      _accountId: string,
      input: UpdatePlaidTransactionInput,
    ) => {
      const row = rows.find((candidate) => candidate.id === id);
      return Boolean(row && Object.assign(row, input));
    },
    deleteForAccount: async (_db: unknown, id: string) => {
      const before = rows.length;
      rows = rows.filter((row) => row.id !== id);
      return rows.length < before;
    },
    deleteManyForAccounts: async (_db: unknown, ids: string[]) => {
      const before = rows.length;
      rows = rows.filter((row) => !ids.includes(row.id));
      return before - rows.length;
    },
    markAsSyncedForAccounts: async (_db: unknown, ids: string[]) =>
      rows
        .filter((row) => ids.includes(row.id))
        .map((row) => (row.syncedToLedger = true)).length,
  };
}

async function fixture() {
  /** What the ledger holds, and whether it can say so. */
  const entries: Entry[] = [];
  const ledger = { answers: true };
  /** Plaid's next answers, in order: a page, or a request that fails. */
  const pages: (Partial<PlaidTransactionsSyncResult> | Error)[] = [];

  const getLedger = async () => ({
    data: { success: true, data: { id: 1, full_name: LEDGER } },
  });
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger },
      admin: { getLedgerByRepoId: getLedger },
    }),
    getPublicApiClient: async () => ({
      // No routing option set, so rows go to main.bean, which exists.
      reports: {
        getLedgerBcioOptions: async () => ({
          data: { success: true, data: {} },
        }),
      },
      ledgers: {
        getLedgerFile: async () => ({ data: { success: true, data: {} } }),
      },
      shell: {
        queryShellPost: async (
          _owner: string,
          _repo: string,
          { query: bql }: { query: string },
        ) => {
          if (!ledger.answers) throw new Error("the ledger did not answer");
          const asked = [...bql.matchAll(/'(plaid:[^']+)'/g)].map((m) => m[1]);
          const held = entries.map((entry) => entry.meta["import-id"]);
          return {
            data: {
              success: true,
              data: {
                result: {
                  types: [],
                  rows: asked
                    .filter((id) => held.includes(id))
                    .map((id) => [id]),
                },
              },
            },
          };
        },
      },
      entries: {
        addBulkEntries: async (
          _owner: string,
          _repo: string,
          body: { entries: { item: Entry }[] },
        ) => {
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
  };
  const staging = stagingTable();
  const item = {
    id: "pitm_1",
    userId: identity.userId,
    ledgerRepoId: 1,
    status: "active",
    accessToken: "stored",
    transactionsCursor: null,
  };
  const account = {
    id: "pacc_1",
    plaidItemId: item.id,
    accountId: "plaid_checking",
    accountName: "Checking",
    institutionName: "First Bank",
    ledgerAccount: "Assets:Bank:Checking",
    currency: "USD",
    enabled: true,
  };
  const models = {
    plaidItem: {
      getById: async () => item,
      updateForBinding: async () => true,
    },
    plaidAccount: {
      getById: async () => account,
      getByItemId: async () => [account],
      getEnabledByItemId: async () => [account],
      getEnabledByLedgerRepoIdAndUserId: async () => [account],
    },
    plaidTransaction: staging,
    plaidSyncLog: { create: async () => ({}) },
    user: {},
  };
  const plaid = {
    getAccounts: async () => [
      { accountId: "plaid_checking", name: "Checking", type: "depository" },
    ],
    transactionsSync: async () => {
      const page = pages.shift();
      if (page instanceof Error) throw page;
      return {
        added: [],
        modified: [],
        removed: [],
        nextCursor: "next",
        hasMore: pages.length > 0,
        ...page,
      };
    },
  };
  const authorization = new AuthorizationService(
    { check: async () => true },
    jest.fn(),
  );
  const plaidSync = new PlaidSyncService(
    plaid as never,
    fava as never,
    models as never,
    {} as never,
    authorization,
  );
  const plaidItem = new PlaidItemService(
    plaid as never,
    fava as never,
    models as never,
    {} as never,
    authorization,
    {} as never,
  );
  query = new PlaidQueryResolver(plaidItem);
  mutation = new PlaidMutationResolver(plaidItem, plaidSync);

  const services = {
    plaidSync,
    plaidItem,
    ledgerData: { getErrors: async () => [] },
  };
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "pending-charge-posts", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const gql = (source: string, variableValues: Record<string, unknown> = {}) =>
    graphql({
      schema,
      source,
      variableValues,
      contextValue: { identity, getCurrentIdentity: () => identity },
    });
  const base = `${rest.url}/api-gateway/v1/ledgers/${LEDGER}/bank-transactions`;

  /** One import of `ids` on each surface: "ok", or the refusal it answers. */
  const importOn = {
    mcp: async (ids: string[], dryRun: boolean) => {
      const tool = await client.callTool({
        name: "importStagedBankTransactions",
        arguments: {
          ledger: LEDGER,
          transactions: rowsOf(ids),
          dry_run: dryRun,
        },
      });
      return tool.isError
        ? (tool.structuredContent as { error: Refusal }).error
        : "ok";
    },
    rest: async (ids: string[], dryRun: boolean) => {
      const response = await fetch(`${base}/submit?dry_run=${dryRun}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transactions: rowsOf(ids) }),
      });
      if (response.status === 200) return "ok";
      const { error } = (await response.json()) as {
        error: Refusal & { metadata?: { hint?: string } };
      };
      return { ...error, hint: error.metadata?.hint };
    },
    gql: async (ids: string[], dryRun: boolean) => {
      const { errors } = await gql(
        `mutation($transactions: [PlaidTransactionSubmitInput!]!, $dryRun: Boolean) {
          submitPlaidTransactionsToLedger(ledgerId: "${LEDGER}", transactions: $transactions, dryRun: $dryRun) { success }
        }`,
        { transactions: rowsOf(ids), dryRun },
      );
      if (!errors) return "ok";
      const { message, extensions } = formatError(
        errors[0].toJSON(),
        errors[0],
      );
      return { message, ...extensions } as Refusal;
    },
  };

  return {
    entries,
    ledger,
    staging,
    importOn,
    client,
    /** One sync that Plaid answers with `answers`, a page each. */
    sync: async (...answers: typeof pages) => {
      pages.splice(0, pages.length, ...answers);
      return plaidSync.syncItemTransactions(
        identity,
        item.id,
        "manual",
        LEDGER,
      );
    },
    /** The staged rows as each surface lists them. */
    list: async () => {
      const fields = "transactionId isPending pendingTransactionId";
      const pick = (rows: unknown) =>
        (rows as Record<string, unknown>[]).map((row) =>
          Object.fromEntries(fields.split(" ").map((f) => [f, row[f]])),
        );
      const tool = await client.callTool({
        name: "listStagedBankTransactions",
        arguments: { ledger: LEDGER },
      });
      const { data } = await gql(
        `{ getUnsyncedPlaidTransactions(ledgerId: "${LEDGER}") { ${fields} } }`,
      );
      return {
        mcp: pick((tool.structuredContent as { result: unknown }).result),
        rest: pick(await (await fetch(`${base}/unsynced`)).json()),
        gql: pick(data?.getUnsyncedPlaidTransactions),
      };
    },
    discard: (ids: string[]) =>
      plaidSync.deleteTransactions(identity, LEDGER, ids),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

interface Refusal {
  code: string;
  message: string;
  hint?: string;
}
const rowsOf = (ids: string[]) =>
  ids.map((transactionId) => ({
    transactionId,
    targetAccount: "Expenses:Food:Restaurants",
  }));
const booked = (entries: Entry[]) =>
  entries.map(({ date, flag, meta, postings }) => [
    date,
    flag,
    meta["import-id"],
    postings[1].units.number,
  ]);

const SURFACES = ["mcp", "rest", "gql"] as const;
type Fixture = Awaited<ReturnType<typeof fixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await fixture();
});
afterEach(() => f.close());

describe("a pending charge that was imported, and then posts", () => {
  beforeEach(async () => {
    await f.sync({ added: [PENDING] });
    expect(await f.importOn.mcp(["pend1"], false)).toBe("ok");
    await f.sync({ added: [POSTED], removed: [{ transactionId: "pend1" }] });
  });

  it.each(SURFACES)(
    "is refused on %s, in the preview and in the commit, and stays one entry",
    async (surface) => {
      for (const dryRun of [true, false]) {
        const refusal = await f.importOn[surface](["post1"], dryRun);
        expect(refusal).toMatchObject({
          code: "BAD_USER_INPUT",
          // The dashboard recognizes the refusal by these words
          // (bank-write-refusal.ts).
          message: expect.stringMatching(
            /^Transaction post1 is the posted version of a pending charge that is already in the ledger \(import-id plaid:pend1\)/,
          ),
          hint: PENDING_ALREADY_IMPORTED_HINT,
        });
      }
      expect(booked(f.entries)).toEqual([
        ["2026-12-20", "!", "plaid:pend1", "40.00"],
      ]);
    },
  );

  it("refuses the batch it is in, and imports the rest without it", async () => {
    await f.sync({
      added: [charge({ transactionId: "lunch", date: "2026-12-22" })],
    });
    expect(await f.importOn.mcp(["lunch", "post1"], false)).toMatchObject({
      message: expect.stringContaining("Transaction post1 "),
    });
    expect(f.entries).toHaveLength(1);

    expect(await f.importOn.mcp(["lunch"], false)).toBe("ok");
    expect(f.entries).toHaveLength(2);
  });

  it("is still found after the entry is corrected as the hint says", async () => {
    Object.assign(f.entries[0], { date: "2026-12-22", flag: "*" });
    f.entries[0].meta["import-id"] = "plaid:post1";
    expect(await f.importOn.mcp(["post1"], true)).toMatchObject({
      message: expect.stringContaining("Transaction post1 is already in the"),
    });
    await f.discard(["post1"]);
    expect((await f.list()).mcp).toEqual([]);
  });

  it("imports the posted row when the pending entry was deleted", async () => {
    f.entries.length = 0;
    expect(await f.importOn.mcp(["post1"], false)).toBe("ok");
    expect(booked(f.entries)).toEqual([
      ["2026-12-22", "*", "plaid:post1", "48.00"],
    ]);
  });

  // The sync removed the pending row and its synced flag, so the ledger's
  // answer is the only guard left: without one nothing is written.
  it.each(SURFACES)(
    "waits on %s while the ledger cannot say what it holds",
    async (surface) => {
      f.ledger.answers = false;
      for (const dryRun of [true, false]) {
        expect(await f.importOn[surface](["post1"], dryRun)).toMatchObject({
          code: "SERVICE_UNAVAILABLE",
          hint: expect.stringContaining("`pendingTransactionId`"),
        });
      }
      expect(f.entries).toHaveLength(1);
    },
  );
});

describe("a charge that is not in the ledger yet", () => {
  it.each(SURFACES)(
    "imports on %s when it posts, its pending version never imported",
    async (surface) => {
      await f.sync({ added: [PENDING] });
      await f.sync({ added: [POSTED], removed: [{ transactionId: "pend1" }] });
      expect(await f.importOn[surface](["post1"], true)).toBe("ok");
      expect(await f.importOn[surface](["post1"], false)).toBe("ok");
      expect(booked(f.entries)).toEqual([
        ["2026-12-22", "*", "plaid:post1", "48.00"],
      ]);
    },
  );

  // The same place, day and amount as an imported pending charge, and Plaid
  // links it to none: only a link refuses a row, never a resemblance.
  it.each(SURFACES)(
    "imports on %s beside an imported pending charge that looks the same",
    async (surface) => {
      await f.sync({ added: [PENDING] });
      expect(await f.importOn[surface](["pend1"], false)).toBe("ok");
      await f.sync({
        added: [
          charge({ transactionId: "second" }),
          charge({ transactionId: "third", pendingTransactionId: "pend9" }),
        ],
      });
      expect(await f.importOn[surface](["second", "third"], false)).toBe("ok");
      expect(booked(f.entries)).toEqual([
        ["2026-12-20", "!", "plaid:pend1", "40.00"],
        ["2026-12-20", "*", "plaid:second", "40.00"],
        ["2026-12-20", "*", "plaid:third", "40.00"],
      ]);
    },
  );

  it("is asked about without a link while the ledger cannot say what it holds", async () => {
    await f.sync({ added: [charge({ transactionId: "lunch" })] });
    f.ledger.answers = false;
    expect(await f.importOn.mcp(["lunch"], false)).toMatchObject({
      code: "BAD_USER_INPUT",
      possibleDuplicates: [{ transactionId: "lunch", reason: "NOT_CHECKED" }],
    });
    expect(f.entries).toEqual([]);
  });
});

/**
 * w31-routine/679. Plaid can put a posted charge and the removal of its pending
 * version on different pages of one update. Each page was written as it was
 * read, so a failure between the two left both rows staged, and an import
 * booked both.
 */
describe("a charge that posts in an update of two pages", () => {
  const FAILURE = new Error("Plaid did not answer the second page");
  const REMOVAL = { removed: [{ transactionId: "pend1" }] };
  // The same payee, day and amount as each half of the pair, and no part of it.
  const OTHER_PENDING = { ...PENDING, transactionId: "pend2" };
  const OTHER_POSTED = {
    ...POSTED,
    transactionId: "post2",
    pendingTransactionId: null,
  };
  const staged = async () =>
    (await f.list()).mcp.map(({ transactionId }) => transactionId);

  describe.each([
    ["with Plaid's link", POSTED],
    // Plaid could not match the two: only its removal says they are one charge.
    ["without a link", { ...POSTED, pendingTransactionId: null }],
  ])("%s", (_name, posted) => {
    const firstPage = { added: [posted, OTHER_POSTED] };
    beforeEach(async () => {
      await f.sync({ added: [PENDING, OTHER_PENDING] });
      await expect(f.sync(firstPage, FAILURE)).rejects.toMatchObject({
        message: expect.stringContaining(FAILURE.message),
      });
    });

    it.each(SURFACES)(
      "is booked once on %s when both rows are sent after the second page failed",
      async (surface) => {
        for (const dryRun of [true, false]) {
          expect(
            await f.importOn[surface](["post1", "pend1"], dryRun),
          ).toMatchObject({
            code: "BAD_USER_INPUT",
            message: expect.stringContaining('not found in database: "post1"'),
          });
        }
        expect(f.entries).toEqual([]);

        // The next sync gets the update again, from its first page.
        await f.sync(firstPage, REMOVAL);
        expect(await staged()).toEqual(["pend2", "post1", "post2"]);
        expect(
          await f.importOn[surface](["post1", "post2", "pend2"], false),
        ).toBe("ok");
        expect(booked(f.entries)).toEqual([
          ["2026-12-22", "*", "plaid:post1", "48.00"],
          ["2026-12-22", "*", "plaid:post2", "48.00"],
          ["2026-12-20", "!", "plaid:pend2", "40.00"],
        ]);
      },
    );

    it.each(SURFACES)(
      "is booked once on %s when the posted row is sent first",
      async (surface) => {
        expect(await f.importOn[surface](["post1"], false)).toMatchObject({
          code: "BAD_USER_INPUT",
        });
        expect(await f.importOn[surface](["pend1"], false)).toBe("ok");
        expect(booked(f.entries)).toEqual([
          ["2026-12-20", "!", "plaid:pend1", "40.00"],
        ]);
      },
    );
  });

  it("is refused when it posts after its pending row was imported in between", async () => {
    await f.sync({ added: [PENDING] });
    await expect(f.sync({ added: [POSTED] }, FAILURE)).rejects.toThrow();
    expect(await f.importOn.mcp(["pend1"], false)).toBe("ok");
    await f.sync({ added: [POSTED] }, REMOVAL);
    expect(await f.importOn.mcp(["post1"], false)).toMatchObject({
      hint: PENDING_ALREADY_IMPORTED_HINT,
    });
    expect(f.entries).toHaveLength(1);
  });

  // The rows are written one at a time, so this can stop between two as well.
  it("is not staged beside its pending row when a write fails, nor lost", async () => {
    await f.sync({ added: [PENDING, OTHER_PENDING] });
    const create = jest
      .spyOn(f.staging, "create")
      .mockRejectedValueOnce(new Error("the database did not answer"));
    await expect(
      f.sync({ added: [OTHER_POSTED, POSTED] }, REMOVAL),
    ).rejects.toThrow();
    expect(await staged()).toEqual(["pend2"]);
    create.mockRestore();

    await f.sync({ added: [OTHER_POSTED, POSTED] }, REMOVAL);
    expect(await staged()).toEqual(["pend2", "post2", "post1"]);
  });

  it("leaves a row staged that a later page adds again", async () => {
    await f.sync({ added: [PENDING] });
    await f.sync(REMOVAL, { added: [PENDING] });
    expect(await staged()).toEqual(["pend1"]);
  });

  it("is staged once when one update both adds and removes its pending row", async () => {
    const result = await f.sync(
      { added: [PENDING] },
      { added: [POSTED] },
      REMOVAL,
    );
    expect(await staged()).toEqual(["post1"]);
    expect(result).toMatchObject({
      transactionsAdded: 1,
      transactionsRemoved: 0,
    });
  });
});

describe("the staged rows", () => {
  it("name the pending charge they replace on every surface", async () => {
    await f.sync({
      added: [charge({ transactionId: "pend2", isPending: true }), POSTED],
    });
    const { mcp, rest, gql } = await f.list();
    expect(mcp).toEqual([
      { transactionId: "pend2", isPending: true, pendingTransactionId: null },
      {
        transactionId: "post1",
        isPending: false,
        pendingTransactionId: "pend1",
      },
    ]);
    expect(rest).toEqual(mcp);
    expect(gql).toEqual(mcp);
  });

  it("take a link that arrives with a change, and keep it when a later change has none", async () => {
    const unlinked = { ...POSTED, pendingTransactionId: null };
    await f.sync({ added: [unlinked] });
    await f.sync({ modified: [POSTED] });
    await f.sync({ modified: [{ ...unlinked, amount: 49 }] });
    expect((await f.list()).mcp).toEqual([
      expect.objectContaining({ pendingTransactionId: "pend1" }),
    ]);
  });

  it("are listed with what `isPending` leads to", async () => {
    const { tools } = await f.client.listTools();
    const { resourceTemplates } = await f.client.listResourceTemplates();
    const descriptions = [
      tools.find((tool) => tool.name === "listStagedBankTransactions"),
      resourceTemplates.find((one) => one.name === "bankUnsyncedTransactions"),
      schema.getQueryType()?.getFields().getUnsyncedPlaidTransactions,
    ].map((described) => described?.description);
    for (const description of descriptions) {
      expect(description).toMatch(
        /`isPending`.*another `transactionId`.*amount.*`pendingTransactionId`/,
      );
    }
  });
});
