import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import {
  ALREADY_IMPORTED_HINT,
  PENDING_ALREADY_IMPORTED_HINT,
} from "@/shared/errors/lookup-hints";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/677. One staged row that a sync had replaced refused the whole
 * batch as "Some transactions not found", naming none, and so did an id sent
 * twice. A batch that did import was written in the table's order, so
 * `entryHashes` named other entries than the request's.
 *
 * w31-routine/684. A batch of rows that were already booked was refused for the
 * first of them alone, so five of them took five tries.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const LEDGER = "alice/main";
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_write",
};

const ITEMS = [
  { id: "pitm_ours", userId: identity.userId, ledgerRepoId: 1 },
  { id: "pitm_theirs", userId: "usr_bob", ledgerRepoId: 1 },
];
const ACCOUNTS = [
  ...ITEMS.map(({ id }) => ({
    id: id.replace("pitm", "pacc"),
    plaidItemId: id,
    ledgerAccount: "Assets:Bank:Checking",
    currency: "USD",
  })),
  {
    id: "pacc_unmapped",
    plaidItemId: "pitm_ours",
    ledgerAccount: null,
    currency: "USD",
  },
];
/** The staging table, in the order the database returns its rows. */
const ROWS = [
  { transactionId: "t1", amount: "1.00", plaidAccountId: "pacc_ours" },
  { transactionId: "t2", amount: "2.00", plaidAccountId: "pacc_ours" },
  { transactionId: "t3", amount: "3.00", plaidAccountId: "pacc_ours" },
  { transactionId: "theirs", amount: "4.00", plaidAccountId: "pacc_theirs" },
  // Booked: by an import of the row itself, of the same transaction staged
  // before a relink, or of the charge while it was pending. The bank account
  // of the first has lost its mapping since.
  ...["synced1", "synced2"].map((transactionId) => ({
    transactionId,
    amount: "5.00",
    plaidAccountId: "pacc_unmapped",
    syncedToLedger: true,
  })),
  ...["held1", "held2"].map((transactionId) => ({
    transactionId,
    amount: "6.00",
    plaidAccountId: "pacc_ours",
  })),
  ...["posted1", "posted2"].map((transactionId) => ({
    transactionId,
    amount: "7.00",
    plaidAccountId: "pacc_ours",
    pendingTransactionId: transactionId.replace("posted", "pend"),
  })),
].map((row) => ({
  syncedToLedger: false,
  ...row,
  id: `ptxn_${row.transactionId}`,
  name: `Shop ${row.transactionId}`,
  date: new Date("2026-12-20T00:00:00Z"),
  isPending: false,
}));
/** The import-ids the ledger holds of the rows that no staging flag marks. */
const HELD = ["held1", "held2", "pend1", "pend2"].map((id) => `plaid:${id}`);

interface Entry {
  meta: Record<string, string>;
  postings: { account: string }[];
}
interface Refusal {
  code: string;
  message: string;
  field?: string;
  hint?: string;
}
type Answer = {
  refusal?: Refusal;
  preview?: (Entry & { transactionId: string })[];
  entryHashes?: string[];
};

let resolver: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [PlaidMutationResolver, HealthResolver],
    container: {
      get: (ctor) =>
        ctor === PlaidMutationResolver ? resolver : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

async function fixture() {
  /** The entries of the ledger's file, in file order. */
  const written: Entry[] = [];
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const getLedger = async () => envelope({ id: 1, full_name: LEDGER });
  const queryShellPost = jest.fn(
    async (_owner: string, _repo: string, { query }: { query: string }) => {
      const rows = HELD.filter((id) => query.includes(`'${id}'`));
      return envelope({ result: { rows: rows.map((id) => [id]) } });
    },
  );
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger },
      admin: { getLedgerByRepoId: getLedger },
    }),
    getPublicApiClient: async () => ({
      // No routing option set, so rows go to main.bean, which exists.
      reports: { getLedgerBcioOptions: async () => envelope({}) },
      ledgers: { getLedgerFile: async () => envelope({ path: "main.bean" }) },
      shell: { queryShellPost },
      entries: {
        // The ledger writes the entries, and answers their hashes, in the
        // order of the request.
        addBulkEntries: async (
          _owner: string,
          _repo: string,
          body: { entries: { item: Entry }[] },
        ) => {
          const items = body.entries.map(({ item }) => item);
          written.push(...items);
          return envelope({
            entry_hashes: items.map((item) => `hash of ${idOf(item)}`),
          });
        },
      },
    }),
  };
  const byId =
    <T extends { id: string }>(rows: T[]) =>
    async (_db: unknown, id: string) =>
      rows.find((row) => row.id === id) ?? null;
  const getByTransactionIds = jest.fn(async (_db: unknown, ids: string[]) =>
    ROWS.filter((row) => ids.includes(row.transactionId)),
  );
  const deleted: string[] = [];
  const models = {
    plaidItem: { getById: byId(ITEMS) },
    plaidAccount: { getById: byId(ACCOUNTS) },
    plaidTransaction: {
      getByTransactionIds,
      markAsSyncedForAccounts: async (_db: unknown, ids: string[]) =>
        ids.length,
      deleteManyForAccounts: async (_db: unknown, ids: string[]) =>
        deleted.push(...ids),
    },
    plaidSyncLog: {},
    user: {},
  };
  const plaidSync = new PlaidSyncService(
    {} as never,
    fava as never,
    models as never,
    {} as never,
    new AuthorizationService({ check: async () => true }, jest.fn()),
  );
  resolver = new PlaidMutationResolver({} as never, plaidSync);
  const services = { plaidSync, ledgerData: { getErrors: async () => [] } };
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "bank-batch-rows", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const onMcp = async (name: string, args: object): Promise<Answer> => {
    const tool = await client.callTool({
      name,
      arguments: { ledger: LEDGER, ...args },
    });
    const content = tool.structuredContent as {
      error: Refusal;
      result: Answer;
    };
    return tool.isError ? { refusal: content.error } : content.result;
  };
  const onRest = async (
    method: string,
    path: string,
    body: object,
  ): Promise<Answer> => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/${LEDGER}/bank-transactions${path}`,
      {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const answer = await response.json();
    return response.status === 200
      ? answer
      : { refusal: { ...answer.error, ...answer.error.metadata } };
  };
  const onGql = async (
    source: string,
    variableValues: Record<string, unknown>,
  ): Promise<Answer> => {
    const { data, errors } = await graphql({
      schema,
      source,
      variableValues,
      contextValue: { identity, getCurrentIdentity: () => identity },
    });
    if (!errors) return Object.values(data!)[0] as Answer;
    const { message, extensions } = formatError(errors[0].toJSON(), errors[0]);
    return { refusal: { message, ...extensions } as Refusal };
  };

  return {
    written,
    deleted,
    getByTransactionIds,
    queryShellPost,
    /** Each write, as each surface takes it. */
    import: {
      mcp: (ids: string[], dryRun: boolean) =>
        onMcp("importStagedBankTransactions", {
          transactions: rowsOf(ids),
          dry_run: dryRun,
        }),
      rest: (ids: string[], dryRun: boolean) =>
        onRest("POST", `/submit?dry_run=${dryRun}`, {
          transactions: rowsOf(ids),
        }),
      gql: (ids: string[], dryRun: boolean) =>
        onGql(
          `mutation($transactions: [PlaidTransactionSubmitInput!]!, $dryRun: Boolean) {
            submitPlaidTransactionsToLedger(ledgerId: "${LEDGER}", transactions: $transactions, dryRun: $dryRun) { preview }
          }`,
          { transactions: rowsOf(ids), dryRun },
        ),
    },
    discard: {
      mcp: (transactionIds: string[], dryRun: boolean) =>
        onMcp("discardStagedBankTransactions", {
          transactionIds,
          dry_run: dryRun,
        }),
      rest: (transactionIds: string[], dryRun: boolean) =>
        onRest("DELETE", `?dry_run=${dryRun}`, { transactionIds }),
      gql: (transactionIds: string[], dryRun: boolean) =>
        onGql(
          `mutation($transactionIds: [String!]!, $dryRun: Boolean) {
            deletePlaidTransactions(ledgerId: "${LEDGER}", transactionIds: $transactionIds, dryRun: $dryRun) { preview { transactionId } }
          }`,
          { transactionIds, dryRun },
        ),
    },
    client,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

/** Each row booked against an account of its own, to see them kept together. */
const rowsOf = (ids: string[]) =>
  ids.map((transactionId) => ({
    transactionId,
    targetAccount: `Expenses:For-${transactionId}`,
  }));
const idOf = ({ meta }: Entry) => meta["import-id"].replace("plaid:", "");
const booked = (entries: Entry[] | undefined) =>
  entries?.map((entry) => [idOf(entry), entry.postings[1].account]);

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  f = await fixture();
});
afterEach(() => f.close());

describe.each([
  ["import", "mcp"],
  ["import", "rest"],
  ["import", "gql"],
  ["discard", "mcp"],
  ["discard", "rest"],
  ["discard", "gql"],
] as const)("one %s of many staged rows on %s", (write, surface) => {
  /** The preview's refusal, which the commit must repeat, changing nothing. */
  const refused = async (ids: string[]) => {
    const { refusal } = await f[write][surface](ids, true);
    expect((await f[write][surface](ids, false)).refusal).toEqual(refusal);
    expect(f.written).toEqual([]);
    expect(f.deleted).toEqual([]);
    expect(refusal).toMatchObject({ code: "BAD_USER_INPUT" });
    return refusal!;
  };

  it("names the rows that are gone, and why they may be", async () => {
    const { message, hint } = await refused(["t2", "gone", "t1", "lost"]);
    expect(message).toMatch(/"gone", "lost"$/);
    expect(message).not.toMatch(/t1|t2/);
    expect(hint).toMatch(/not its row `id`.* sync .*read the list again/);
  });

  it("names another user's row as it names one that is gone", async () => {
    const theirs = await refused(["t2", "theirs"]);
    const gone = await refused(["t2", "gone"]);
    expect({
      ...theirs,
      message: theirs.message.replace("theirs", "gone"),
    }).toEqual(gone);
    expect((await refused(["theirs", "gone"])).message).toMatch(
      /"theirs", "gone"$/,
    );
  });

  it("refuses a row sent twice by name, before any lookup", async () => {
    const { message, hint } = await refused(["t2", "t1", "t2", "t2"]);
    expect(message).toMatch(/more than once: "t2"$/);
    expect(hint).toMatch(/once/);
    expect(f.getByTransactionIds).not.toHaveBeenCalled();
  });

  it("keeps the order of the request", async () => {
    const ids = ["t3", "t1", "t2"];
    const { preview } = await f[write][surface](ids, true);
    const answer = await f[write][surface](ids, false);
    if (write === "discard") {
      expect(preview?.map((row) => row.transactionId)).toEqual(ids);
      expect(f.deleted).toEqual(["ptxn_t3", "ptxn_t1", "ptxn_t2"]);
      return;
    }
    const inOrder = ids.map((id) => [id, `Expenses:For-${id}`]);
    expect(booked(preview)).toEqual(inOrder);
    expect(booked(f.written)).toEqual(inOrder);
    // GraphQL's result has no `entryHashes`.
    if (surface !== "gql")
      expect(answer.entryHashes).toEqual(ids.map((id) => `hash of ${id}`));
  });
});

it("names ten rows at most, then counts the rest", async () => {
  const gone = Array.from({ length: 12 }, (_, index) => `gone${index}`);
  const { refusal } = await f.import.mcp(["t1", ...gone], true);
  expect(refusal?.message).toMatch(/"gone0", .*"gone9" and 2 more$/);
  const { refusal: repeated } = await f.import.mcp([...gone, ...gone], true);
  expect(repeated?.message).toMatch(/"gone0", .*"gone9" and 2 more$/);
});

describe.each(["mcp", "rest", "gql"] as const)(
  "a batch with several booked rows on %s",
  (surface) => {
    /** Every refusal of the preview, which the commit repeats. */
    const refused = async (write: "import" | "discard", ids: string[]) => {
      const { refusal } = await f[write][surface](ids, true);
      expect((await f[write][surface](ids, false)).refusal).toEqual(refusal);
      expect(f.written).toEqual([]);
      expect(f.deleted).toEqual([]);
      expect(refusal).toMatchObject({ code: "BAD_USER_INPUT" });
      return refusal!;
    };

    // The dashboard recognizes the refusals by these words
    // (bank-write-refusal.ts); so do its tests, which quote them.
    it("names every one of one kind", async () => {
      expect(
        await refused("import", ["t1", "synced2", "synced1"]),
      ).toMatchObject({
        message: 'Transactions "synced2", "synced1" already synced to ledger',
        hint: ALREADY_IMPORTED_HINT,
      });
      expect(await refused("import", ["held1", "t1", "held2"])).toMatchObject({
        message:
          'Transactions "held1", "held2" are already in the ledger (import-id plaid:<transactionId>); delete the staged rows instead of submitting them again',
        hint: ALREADY_IMPORTED_HINT,
      });
      expect(
        await refused("import", ["posted2", "t1", "posted1"]),
      ).toMatchObject({
        message:
          'Transactions "posted2", "posted1" are the posted versions of pending charges that are already in the ledger (import-ids, in this order: plaid:pend2, plaid:pend1); correct those entries and delete the staged rows instead of submitting them',
        hint: PENDING_ALREADY_IMPORTED_HINT,
      });
      expect(
        await refused("discard", ["synced1", "t1", "synced2"]),
      ).toMatchObject({
        message:
          'Transactions "synced1", "synced2" already synced to ledger and cannot be deleted',
      });
    });

    it("names every one of every kind in one refusal, so the rest imports at the second try", async () => {
      const booked = ["posted1", "held1", "synced1", "held2"];
      expect(await refused("import", [...booked, "t1"])).toMatchObject({
        message:
          "Transaction synced1 already synced to ledger. " +
          'Transactions "held1", "held2" are already in the ledger (import-id plaid:<transactionId>); delete the staged rows instead of submitting them again. ' +
          "Transaction posted1 is the posted version of a pending charge that is already in the ledger (import-id plaid:pend1); correct that entry and delete the staged row instead of submitting it",
        hint: `${ALREADY_IMPORTED_HINT} ${PENDING_ALREADY_IMPORTED_HINT}`,
      });
      expect((await f.import[surface](["t1"], false)).refusal).toBeUndefined();
      expect(f.written.map(idOf)).toEqual(["t1"]);
    });

    it("still names the rows it knows are booked when the ledger does not answer", async () => {
      f.queryShellPost.mockRejectedValue(new Error("ledger unavailable"));
      expect(
        (await refused("import", ["posted1", "synced1", "synced2"])).message,
      ).toBe('Transactions "synced1", "synced2" already synced to ledger');
    });
  },
);

// Which rows the ledger holds shows nowhere else, so no count stands for them.
it("names every booked row, however many", async () => {
  const many = Array.from({ length: 25 }, (_, index) => `many${index}`);
  f.getByTransactionIds.mockImplementation(async () =>
    many.map((transactionId) => ({ ...ROWS[0], transactionId })),
  );
  f.queryShellPost.mockImplementation(async () => ({
    data: {
      success: true,
      data: { result: { rows: many.map((id) => [`plaid:${id}`]) } },
    },
  }));
  const { refusal } = await f.import.mcp(many, true);
  for (const id of many) expect(refusal?.message).toContain(`"${id}"`);
});
